"""Activate only the verified Qt accessibility flag in the logged-in WeChat process.

Pattern/PE approach adapted from fanyuantaier/wechatauto-replica (Apache-2.0).
No code injection, hooks, global screen-reader settings, or disk modifications.
Unrecognized or ambiguous binaries are refused. Failed activation is rolled back.
"""
import ctypes
from ctypes import wintypes
import mmap
import os
import re
import struct
import time

PATTERN = re.compile(rb'\x48\x85\xc9\x0f\x84....\x80\x3d(?P<disp>.{4})\x00\x0f\x84', re.S)
XREF = re.compile(rb'\x8d[\x05\x0d\x15\x1d\x25\x2d\x35\x3d](....)', re.S)


def candidates(data):
    try:
        pe = struct.unpack_from('<I', data, 0x3c)[0]
        if data[:2] != b'MZ' or data[pe:pe+4] != b'PE\0\0':
            return []
        count, size = struct.unpack_from('<H', data, pe+6)[0], struct.unpack_from('<H', data, pe+20)[0]
        if count > 96 or struct.unpack_from('<H', data, pe+24)[0] != 0x20b:
            return []
        sections = []
        for i in range(count):
            off = pe+24+size+i*40
            vsize, rva, rawsize, raw = struct.unpack_from('<IIII', data, off+8)
            flags = struct.unpack_from('<I', data, off+36)[0]
            if raw+rawsize > len(data):
                return []
            sections.append((rva, vsize, raw, rawsize, flags))
        def rva_for(offset):
            return next((rva+offset-raw for rva, _, raw, length, _ in sections if raw <= offset < raw+length), None)
        core = data.find(b'qt.accessibility.core')
        core_rva = rva_for(core)
        if core_rva is None:
            return []
        refs = []
        for rva, _, raw, length, flags in sections:
            if not flags & 0x20000000:
                continue
            for match in XREF.finditer(data, raw, raw+length):
                target = rva+match.start()-raw+6+struct.unpack('<i', match.group(1))[0]
                if target == core_rva:
                    refs.append(rva+match.start()-raw)
        found = {}
        for match in PATTERN.finditer(data):
            start, disp = rva_for(match.start()), rva_for(match.start('disp'))
            if start is None or disp is None or not refs or min(abs(start-x) for x in refs) > 0x20000:
                continue
            target = disp+5+struct.unpack('<i', match.group('disp'))[0]
            if not any(r <= start < r+max(v, n) and f & 0x20000000 for r, v, _, n, f in sections):
                continue
            if any(r <= target < r+max(v, n) and f & 0x80000000 and not f & 0x20000000 for r, v, _, n, f in sections):
                found[target] = (target, start, bytes(match.group(0)))
        return list(found.values())
    except (IndexError, ValueError, struct.error):
        return []


class ModuleEntry(ctypes.Structure):
    _fields_ = [('size', wintypes.DWORD), ('module_id', wintypes.DWORD), ('pid', wintypes.DWORD), ('global_count', wintypes.DWORD), ('count', wintypes.DWORD), ('base', ctypes.c_void_p), ('base_size', wintypes.DWORD), ('module', wintypes.HMODULE), ('name', wintypes.WCHAR*256), ('path', wintypes.WCHAR*260)]


def activate(window, verify):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.CreateToolhelp32Snapshot.argtypes = [wintypes.DWORD, wintypes.DWORD]
    kernel.CreateToolhelp32Snapshot.restype = wintypes.HANDLE
    kernel.Module32FirstW.argtypes = kernel.Module32NextW.argtypes = [wintypes.HANDLE, ctypes.POINTER(ModuleEntry)]
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    snapshot = kernel.CreateToolhelp32Snapshot(0x18, window.ProcessId)
    if snapshot == ctypes.c_void_p(-1).value:
        return False
    dll = None
    try:
        entry = ModuleEntry(); entry.size = ctypes.sizeof(entry)
        more = kernel.Module32FirstW(snapshot, ctypes.byref(entry))
        while more:
            if entry.name.lower() == 'weixin.dll':
                dll = (int(entry.base), int(entry.base_size), entry.path)
                break
            more = kernel.Module32NextW(snapshot, ctypes.byref(entry))
    finally:
        kernel.CloseHandle(snapshot)
    if not dll or not os.path.isfile(dll[2]):
        return False
    with open(dll[2], 'rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as data:
        points = candidates(data)
    # One proven target only; no speculative writes through a list of addresses.
    if len(points) != 1:
        return False
    target, instruction, expected = points[0]
    if not (0 < target < dll[1] and 0 < instruction < dll[1]-len(expected)):
        return False
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.ReadProcessMemory.argtypes = kernel.WriteProcessMemory.argtypes = [wintypes.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
    handle = kernel.OpenProcess(0x438, False, window.ProcessId)
    if not handle:
        return False
    original = None; verified = False; changed = False
    def read(address, length):
        value = ctypes.create_string_buffer(length); done = ctypes.c_size_t()
        if kernel.ReadProcessMemory(handle, address, value, length, ctypes.byref(done)) and done.value == length:
            return value.raw
    def write(value):
        byte = ctypes.c_ubyte(value); done = ctypes.c_size_t()
        return bool(kernel.WriteProcessMemory(handle, dll[0]+target, ctypes.byref(byte), 1, ctypes.byref(done)) and done.value == 1)
    try:
        if read(dll[0]+instruction, len(expected)) != expected:
            return False
        raw = read(dll[0]+target, 1)
        if raw not in (b'\0', b'\1'):
            return False
        original = raw[0]
        if original == 0:
            changed = write(1)
            if not changed or read(dll[0]+target, 1) != b'\1':
                return False
        deadline = time.monotonic()+1.5
        while time.monotonic() < deadline:
            if verify():
                verified = True
                return True
            time.sleep(.1)
        return False
    finally:
        if changed and not verified and original is not None:
            write(original)
        kernel.CloseHandle(handle)
