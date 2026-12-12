"""Read-only, account-scoped WeChat key discovery. No hooks, injection or dumps.

Config.Cipher layout adapted from TheRaptors/wechat-cli, commit
6770e1e0c0847e193fb3e3b22e4cd6b93de9aacc (Apache-2.0), scanner_windows.py,
itself based on TANGandXUE/wcdb-key-tool (MIT). See ../rebuild-licenses.
Local changes: bounded reads, no secret logging or plaintext output files,
NDJSON pipe only, account selection and page authentication before returning.
"""
import csv
import ctypes
import ctypes.wintypes as wt
import hashlib
import hmac
import io
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import sys
import time

NAME = b'com.Tencent.WCDB.Config.Cipher'
MASK = bytes.fromhex('d2c7442458020000004889442450488b450048844c2448488944254048584c24')
LITERAL = re.compile(rb"[xX]'([0-9a-fA-F]{64,192})'")
PAGE = 4096

def emit(value):
    print(json.dumps(value, ensure_ascii=True), flush=True)

def progress(message):
    emit({'type': 'progress', 'message': message, 'level': 0})

def verify(key, page):
    if len(key) != 32 or len(page) != PAGE:
        return False
    mac = hashlib.pbkdf2_hmac('sha512', key, bytes(x ^ 0x3a for x in page[:16]), 2, 32)
    actual = hmac.new(mac, page[16:4032] + struct.pack('<I', 1), hashlib.sha512).digest()
    return hmac.compare_digest(actual, page[4032:])

def candidates(data, encoded=True):
    if not data or len(data) > 2 * 1024 * 1024 + 256:
        return []
    if encoded:
        if len(data) > 1024:
            return []
        data = bytes(value ^ MASK[i % len(MASK)] for i, value in enumerate(data))
    result = []
    for match in LITERAL.finditer(data):
        run = match.group(1).decode('ascii').lower()
        starts = {0}
        if len(run) > 96:
            starts.update(range(0, len(run) - 63, 32))
            starts.add(len(run) - 64)
        for start in sorted(starts):
            key = bytes.fromhex(run[start:start+64])
            if len(key) == 32 and len(set(key)) >= 15:
                salt = run[start+64:start+96] if start+96 <= len(run) else None
                result.append((key, salt))
    return result

def resolve_account(db_path='', account_id='', allow_multiple=False):
    roots = []
    if db_path:
        selected = Path(db_path).expanduser().resolve()
        if not selected.exists():
            raise ValueError('选择的数据库路径不存在，请重新选择微信数据目录')
        if selected.is_file():
            selected = selected.parent
        for current in [selected, *list(selected.parents)[:3]]:
            if current.name.lower() == 'db_storage':
                roots = [current.parent]
                break
            if (current / 'db_storage').is_dir():
                roots = [current]
                break
        if not roots:
            roots = [selected]
    else:
        config = Path(os.environ.get('APPDATA', '')) / 'Tencent/xwechat/config'
        if config.is_dir():
            for ini in list(config.glob('*.ini'))[:64]:
                try:
                    raw = ini.read_bytes()[:4096]
                    for encoding in ('utf-8-sig', 'utf-16', 'gbk'):
                        try:
                            text = raw.decode(encoding).strip()
                            if text and not any(c in text for c in '\r\n\0') and Path(text).is_dir():
                                roots.append(Path(text))
                                break
                        except (UnicodeError, ValueError, OSError):
                            pass
                except OSError:
                    pass
        roots.extend([Path.home() / 'Documents', Path.home() / 'Documents/xwechat_files'])
    accounts = {}
    requested = account_id.strip().lower()
    if requested and (any(c in requested for c in '\\/\0') or requested in ('.', '..')):
        raise ValueError('账号 ID 格式不正确')
    for root in roots:
        if not root.is_dir():
            continue
        possible = [root]
        if root.name.lower() == 'db_storage':
            possible.append(root.parent)
        for base in (root, root / 'xwechat_files'):
            if base.is_dir():
                possible.extend(p for p in list(base.iterdir())[:512] if p.is_dir() and not p.is_symlink())
        for account in possible:
            storage = account / 'db_storage'
            if not storage.is_dir() or storage.is_symlink():
                continue
            name = account.name.lower()
            if requested and not (name == requested or name.startswith(requested + '_')):
                continue
            sessions = [storage / 'session/session.db', storage / 'session.db']
            if any(p.is_file() for p in sessions):
                accounts[os.path.normcase(str(account.resolve()))] = account.resolve()
    if not accounts:
        raise ValueError('未找到此账号的 session.db；可选择账号文件夹或 db_storage，再自动获取密钥')
    exact = [p for p in accounts.values() if p.name.lower() == requested]
    if len(exact) == 1:
        return exact[0]
    if len(accounts) != 1:
        if allow_multiple and len(accounts) <= 8:
            return list(accounts.values())
        raise ValueError('检测到多个微信账号，请选择当前登录账号的文件夹后重试')
    return next(iter(accounts.values()))

def pages_for(account):
    pages, session_salt = {}, None
    root = account / 'db_storage'
    count = 0
    for current, dirs, files in os.walk(root, followlinks=False):
        dirs[:] = [d for d in dirs if not (Path(current) / d).is_symlink()]
        for name in files:
            if not name.lower().endswith('.db'):
                continue
            count += 1
            if count > 1024:
                raise ValueError('账号数据库数量超过扫描上限')
            file = Path(current) / name
            if file.is_symlink():
                continue
            with file.open('rb') as stream:
                page = stream.read(PAGE)
            if len(page) != PAGE or page.startswith(b'SQLite format 3\0'):
                continue
            salt = page[:16].hex()
            pages.setdefault(salt, page)
            if name.lower() == 'session.db':
                session_salt = salt
    if not session_salt:
        raise ValueError('未找到受支持的加密会话数据库')
    return pages, session_salt

class MBI(ctypes.Structure):
    _fields_ = [('base', ctypes.c_uint64), ('allocation', ctypes.c_uint64), ('allocation_protect', wt.DWORD), ('pad1', wt.DWORD), ('size', ctypes.c_uint64), ('state', wt.DWORD), ('protect', wt.DWORD), ('type', wt.DWORD), ('pad2', wt.DWORD)]

def scan(pages, timeout=90):
    kernel = ctypes.WinDLL('kernel32', use_last_error=True)
    kernel.OpenProcess.argtypes = [wt.DWORD, wt.BOOL, wt.DWORD]
    kernel.OpenProcess.restype = wt.HANDLE
    kernel.CloseHandle.argtypes = [wt.HANDLE]
    kernel.ReadProcessMemory.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
    kernel.VirtualQueryEx.argtypes = [wt.HANDLE, ctypes.c_void_p, ctypes.POINTER(MBI), ctypes.c_size_t]
    kernel.VirtualQueryEx.restype = ctypes.c_size_t
    rows = subprocess.run(['tasklist.exe', '/FI', 'IMAGENAME eq Weixin.exe', '/FO', 'CSV', '/NH'], capture_output=True, timeout=10, creationflags=0x08000000).stdout.decode('mbcs', errors='replace')
    pids = []
    for row in csv.reader(io.StringIO(rows)):
        if len(row) >= 5 and row[0].lower() == 'weixin.exe' and row[1].isdigit():
            memory = int(''.join(c for c in row[4] if c.isdigit()) or '0')
            pids.append((int(row[1]), memory))
    if not pids:
        raise ValueError('微信进程未运行，请先启动并登录微信')
    deadline, total, found, seen = time.monotonic() + min(max(timeout, 5), 120), 0, {}, set()
    opened = 0
    def guard():
        if time.monotonic() > deadline or total > 4 * 1024**3:
            raise TimeoutError('只读扫描已到达上限，请在微信打开聊天后重试')
    def accept(key, salt):
        identity = key.hex()
        if identity in seen:
            return
        seen.add(identity)
        targets = [salt] if salt in pages else list(pages)
        for target in targets:
            if target not in found and verify(key, pages[target]):
                found[target] = identity
                progress(f'已验证 {len(found)} 个数据库，正在识别当前账号…')
    limited = False
    try:
        for pid, _ in sorted(pids, key=lambda item: item[1], reverse=True)[:12]:
            guard()
            handle = kernel.OpenProcess(0x0410, False, pid)
            if not handle:
                continue
            opened += 1
            def read(address, length):
                nonlocal total
                guard()
                if address < 0x10000 or address >= 0x800000000000 or length <= 0 or length > 2 * 1024 * 1024:
                    return b''
                buffer = ctypes.create_string_buffer(length)
                count = ctypes.c_size_t()
                kernel.ReadProcessMemory(handle, address, buffer, length, ctypes.byref(count))
                total += length
                return buffer.raw[:count.value]
            try:
                regions, address, region_count = [], 0, 0
                mbi = MBI()
                while address < 0x800000000000:
                    guard()
                    if not kernel.VirtualQueryEx(handle, address, ctypes.byref(mbi), ctypes.sizeof(mbi)):
                        break
                    region_count += 1
                    if region_count > 200000:
                        raise ValueError('微信内存区域数量超过上限')
                    if mbi.state == 0x1000 and not (mbi.protect & 0x100) and mbi.protect & 0xff in (2, 4, 8, 0x20, 0x40, 0x80):
                        regions.append((mbi.base, mbi.size))
                    following = mbi.base + mbi.size
                    if following <= address:
                        break
                    address = following
                def chunks(overlap):
                    for base, length in regions:
                        tail = b''
                        for offset in range(0, length, 2 * 1024 * 1024):
                            data = read(base+offset, min(2 * 1024 * 1024, length-offset))
                            if not data:
                                tail = b''
                                continue
                            yield base+offset-len(tail), tail+data
                            tail = data[-overlap:] if overlap else b''
                names = set()
                progress('正在只读检测已登录微信的数据库配置…')
                for base, data in chunks(192):
                    position = data.find(NAME)
                    while position >= 0:
                        names.add(base+position)
                        position = data.find(NAME, position+1)
                    for key, salt in candidates(data, False):
                        accept(key, salt)
                    if len(found) == len(pages):
                        break
                patterns = [struct.pack('<QQ', address, len(NAME)) for address in names]
                if len(patterns) > 256:
                    raise ValueError('数据库配置标识数量异常')
                for base, data in chunks(128):
                    if len(found) == len(pages):
                        break
                    for pattern in patterns:
                        pos = data.find(pattern)
                        while pos >= 0:
                            node = read(base+pos-16, 80)
                            if len(node) >= 64:
                                pointer = struct.unpack_from('<Q', node, 40)[0]
                                obj = read(pointer+0x88, 40)
                                if len(obj) >= 24:
                                    blob_pointer, length = struct.unpack_from('<QQ', obj, 8)
                                    if 0 < length <= 1024:
                                        for key, salt in candidates(read(blob_pointer, length)):
                                            accept(key, salt)
                            pos = data.find(pattern, pos+1)
            finally:
                kernel.CloseHandle(handle)
            if len(found) == len(pages):
                break
    except TimeoutError:
        if not found:
            raise
        limited = True
        progress('已保留通过验证的数据库密钥，正在完成连接…')
    # Older builds may share one raw key across databases with different salts.
    for salt, page in pages.items():
        if salt not in found:
            for value in set(found.values()):
                if verify(bytes.fromhex(value), page):
                    found[salt] = value
                    break
    if not opened:
        raise ValueError('系统拒绝只读访问微信进程，请让本软件与微信以相同权限运行')
    return found, {'databases': len(pages), 'verified': len(found), 'processes': opened, 'readOnly': True, 'limited': limited}

def main():
    request_line = sys.stdin.buffer.readline(16385)
    if len(request_line) > 16384:
        raise ValueError('请求超过大小上限')
    request = json.loads(request_line)
    selected = resolve_account(str(request.get('dbPath') or ''), str(request.get('accountId') or ''), allow_multiple=True)
    accounts = selected if isinstance(selected, list) else [selected]
    grouped = [(account, *pages_for(account)) for account in accounts]
    pages = {salt: page for _, account_pages, _ in grouped for salt, page in account_pages.items()}
    found, summary = scan(pages)
    matched = [(account, account_pages, salt) for account, account_pages, salt in grouped if salt in found]
    if not matched:
        raise ValueError('未验证到此账号的会话密钥，请确认微信已登录且选择的是当前账号目录')
    if len(matched) != 1:
        raise ValueError('多个账号的会话密钥仍在微信内存中，请选择要连接的账号文件夹后重试')
    account, account_pages, session_salt = matched[0]
    found = {salt: key for salt, key in found.items() if salt in account_pages}
    summary['databases'], summary['verified'] = len(account_pages), len(found)
    emit({'type': 'result', 'success': True, 'key': found[session_salt], 'databaseKeys': found, 'accountId': account.name, 'accountDir': str(account), 'dbPath': str(account.parent), 'summary': summary})

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Known error messages contain no key, address, salt, or memory content.
        text = str(error) if isinstance(error, (ValueError, TimeoutError)) else '只读密钥检测失败，请检查微信登录状态和数据目录'
        emit({'type': 'result', 'success': False, 'error': text})
        sys.exit(1)
