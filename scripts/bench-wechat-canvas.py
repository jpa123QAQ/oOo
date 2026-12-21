"""Offline send timing with real WinRT OCR on synthetic pixels, no window I/O."""
import statistics
import time
from types import SimpleNamespace
from unittest.mock import patch
from PIL import Image, ImageDraw, ImageFont
import windows_sender as ws
import visual_composer as vc

TEXT = '合成测试'
NAME = '文件传输助手'
frame = vc.Frame(306, 494, 868, 627, 1)
font = ImageFont.truetype('msyh.ttc', 14)

def paint(typed=False, sent=False):
    im = Image.new('RGB', (880, 640), '#1e1e1f')
    draw = ImageDraw.Draw(im)
    draw.text((316, 54), NAME, font=font, fill='white', anchor='lm')
    for y in (494, 627):
        draw.line((315, y, 859, y), fill='#505050')
    draw.rectangle((804, 593, 862, 621), fill='#009955' if typed else '#454545')
    draw.text((833, 606), '发送', font=font, fill='white', anchor='mm')
    if typed:
        draw.text((320, 515), TEXT, font=font, fill='white', anchor='lm')
    if sent:
        draw.rectangle((721, 418, 817, 460), fill='#95ec69')
        draw.text((769, 439), TEXT, font=font, fill='black', anchor='mm')
    return im

clear, typed, sent = paint(), paint(True), paint(sent=True)
assert vc.detect_frame(clear, 1)==frame
vc.verify_title(clear, frame, NAME)
for image in [clear,typed]:
    assert vc.matches_text(frame.button(image),'发送',1)
assert vc.reads_message(frame.draft(typed),TEXT,1)
probe=vc.CanvasComposer(0,NAME,lambda:None)
probe.frame=frame
assert probe.has_new_message(typed,sent,TEXT)

def run():
    transport = ws.WeChatConnection()
    transport.chat, transport.client_pid, transport.client_hwnd = NAME, 42, 0
    window = SimpleNamespace(ProcessId=42, NativeWindowHandle=0, ClassName='Qt5QWindowIcon')
    start = time.perf_counter()
    clicks, captures, chars = [], [], []
    def capture(self):
        captures.append(time.perf_counter())
        return sent if clicks else typed if chars else clear
    def click(self, point):
        if point==frame.send_point:
            assert ''.join(chars)==TEXT
            clicks.append(time.perf_counter())
        else:
            assert point==frame.input_point
    def post(self, msg, key, detail):
        assert msg==0x102
        chars.append(chr(key))
    with patch.object(vc.CanvasComposer,'capture',capture),patch.object(vc.CanvasComposer,'click',click),patch.object(vc.CanvasComposer,'post',post),patch.object(ws,'genuine_wechat',return_value=True),patch.object(vc,'recognize',wraps=vc.recognize) as recognition:
        message = transport.visual_action(window,0,TEXT)
        assert len(clicks)==1 and '回显' in message
        return (clicks[0]-start)*1000,(time.perf_counter()-start)*1000,len(captures),recognition.call_count

if __name__=='__main__':
    run()
    results=[run() for _ in range(12)]
    print('12 offline samples: click ms / echo ms / captures / OCR calls')
    print('median', [round(statistics.median(col),2) for col in zip(*results)])
    print('max', [round(max(col),2) for col in zip(*results)])
