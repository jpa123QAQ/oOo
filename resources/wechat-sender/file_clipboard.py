"""Short-lived CF_HDROP transfer, restoring the exact previous HGLOBAL formats."""
import ctypes as C
from ctypes import wintypes as w
from contextlib import contextmanager
import struct
import time
from visual_composer import VisualUnavailable

u=C.WinDLL('user32')
k=C.WinDLL('kernel32')
for name, args, result in [
    ('GlobalSize',[w.HGLOBAL],C.c_size_t),('GlobalLock',[w.HGLOBAL],C.c_void_p),
    ('GlobalUnlock',[w.HGLOBAL],w.BOOL),('GlobalAlloc',[w.UINT,C.c_size_t],w.HGLOBAL),
    ('GlobalFree',[w.HGLOBAL],w.HGLOBAL)]:
    fn=getattr(k,name)
    fn.argtypes,fn.restype=args,result
u.GetClipboardData.restype=w.HANDLE
u.SetClipboardData.argtypes=[w.UINT,w.HANDLE]
u.SetClipboardData.restype=w.HANDLE
u.CreateWindowExW.restype=w.HWND
u.CreateWindowExW.argtypes=[w.DWORD,w.LPCWSTR,w.LPCWSTR,w.DWORD,C.c_int,C.c_int,C.c_int,C.c_int,w.HWND,w.HMENU,w.HINSTANCE,C.c_void_p]
u.OpenClipboard.argtypes=u.DestroyWindow.argtypes=[w.HWND]


@contextmanager
def opened(hwnd):
    for _ in range(24):
        if u.OpenClipboard(hwnd):
            break
        time.sleep(.025)
    else:
        raise VisualUnavailable('剪贴板正在使用，请稍后重试。')
    try:
        yield
    finally:
        u.CloseClipboard()


def snapshot():
    saved={}
    fmt=0
    total=0
    while True:
        fmt=u.EnumClipboardFormats(fmt)
        if not fmt:
            return saved
        if fmt in (2,3,9,14) and (fmt != 2 or not u.IsClipboardFormatAvailable(8)):
            raise VisualUnavailable('剪贴板含特殊对象，已保留原内容，请稍后重试。')
        if fmt==2:
            continue
        handle=u.GetClipboardData(fmt)
        size=k.GlobalSize(handle)
        total+=size
        if not size or total>64*1024**2:
            raise VisualUnavailable('无法安全保存当前剪贴板，未发送附件。')
        ptr=k.GlobalLock(handle)
        if not ptr:
            raise VisualUnavailable('当前剪贴板不可保存。')
        try:
            saved[fmt]=C.string_at(ptr,size)
        finally:
            k.GlobalUnlock(handle)


def replace(items):
    handles={}
    try:
        for fmt, data in items.items():
            handle=k.GlobalAlloc(0x42,len(data))
            handles[fmt]=handle
            ptr=k.GlobalLock(handle)
            if not ptr:
                raise VisualUnavailable('剪贴板内存不足。')
            C.memmove(ptr,data,len(data))
            k.GlobalUnlock(handle)
        if not u.EmptyClipboard():
            raise VisualUnavailable('无法写入剪贴板。')
        for fmt in items:
            if not u.SetClipboardData(fmt,handles[fmt]):
                raise VisualUnavailable('剪贴板传输未完成。')
            del handles[fmt]
    finally:
        for handle in handles.values():
            k.GlobalFree(handle)


@contextmanager
def transfer(path):
    hwnd=u.CreateWindowExW(0,'STATIC','',0,0,0,0,0,-3,None,None,None)
    if not hwnd:
        raise VisualUnavailable('无法准备附件传输。')
    try:
        data=struct.pack('<IiiII',20,0,0,0,1)+(str(path)+'\0\0').encode('utf-16-le')
        private=u.RegisterClipboardFormatW('ExcludeClipboardContentFromMonitorProcessing')
        with opened(hwnd):
            original=snapshot()
            try:
                replace({private:bytes(4),15:data})
            except Exception:
                replace(original)
                raise
            sequence=u.GetClipboardSequenceNumber()
        def unchanged():
            return u.GetClipboardSequenceNumber()==sequence
        try:
            yield unchanged
        finally:
            with opened(hwnd):
                if unchanged():
                    replace(original)
    finally:
        u.DestroyWindow(hwnd)

