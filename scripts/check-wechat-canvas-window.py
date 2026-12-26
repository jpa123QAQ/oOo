"""Exercise the actual Windows Qt input path on our own isolated off-screen
test window. No chat app lookup, clipboard operations, external messages,
keyboard hooks or global input. Requires Windows, PyQt5 and sender packages.
"""
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import sys
import threading
import time
from statistics import median

from PyQt5.QtCore import Qt, QTimer, pyqtSignal
from PyQt5.QtGui import QPainter, QFont, QColor, QImage
from PIL import Image
from PyQt5.QtWidgets import QApplication, QWidget

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'resources/wechat-sender'))
import visual_composer as vc

TITLE = '文件传输助手'
SEQUENCE = ['你好', '对对对', '1', '？', '！', '哈哈', '6767676767', 'OK', '收到，谢谢！',
            '明天见', '测试A1', '好', '好', '好', 'hello']
USER = ctypes.WinDLL('user32')


class Fixture(QWidget):
    snapshot = pyqtSignal(object)

    def paint_snapshot(self, out):
        # Off-screen QWidget does not implement PrintWindow. Capture its
        # actual Qt raster on the GUI thread instead of the all-black DWM tile.
        image = self.grab().toImage().convertToFormat(QImage.Format_RGB32)
        out.append(Image.frombytes('RGB',(image.width(),image.height()),
                                   image.constBits().asstring(image.byteCount()),'raw','BGRX'))

    def __init__(self):
        super().__init__(None, Qt.FramelessWindowHint | Qt.Tool | Qt.WindowDoesNotAcceptFocus)
        self.snapshot.connect(self.paint_snapshot, Qt.BlockingQueuedConnection)
        self.setAttribute(Qt.WA_ShowWithoutActivating)
        self.setWindowTitle('oOo synthetic input fixture')
        self.setGeometry(-11000, -10000, 880, 640)
        self.typed = ''
        self.editing = False
        self.sent = []
        self.presses = 0
        self.title = TITLE

    def nativeEvent(self, event_type, msg):
        message = wintypes.MSG.from_address(int(msg))
        if message.message == 0x102 and self.editing:
            self.typed += chr(message.wParam)
            self.update()
            return True, 0
        return False, 0

    def mouseReleaseEvent(self, event):
        if 313 <= event.x() < 810 and 500 <= event.y() < 566:
            self.editing = True
        elif 804 <= event.x() <= 862 and 593 <= event.y() <= 621:
            self.presses += 1
            if self.typed:
                self.sent.append(self.typed)
                self.typed = ''
        self.update()

    def paintEvent(self, event):
        p = QPainter(self)
        p.fillRect(self.rect(), QColor('#1e1e1f'))
        font = QFont('Microsoft YaHei UI')
        font.setPixelSize(14)
        p.setFont(font)
        p.setPen(Qt.white)
        p.drawText(316, 60, self.title)
        p.drawText(320, 520, self.typed)
        p.setPen(QColor('#505050'))
        for y in (494, 627):
            p.drawLine(315, y, 859, y)
        p.fillRect(804, 593, 59, 29, QColor('#009955' if self.typed else '#454545'))
        p.setPen(Qt.white)
        p.drawText(819, 612, '发送')
        p.setPen(Qt.black)
        for i, text in enumerate(reversed(self.sent[-3:])):
            width = p.fontMetrics().horizontalAdvance(text) + 36
            p.fillRect(817-width, 418-i*56, width, 43, QColor('#95ec69'))
            p.drawText(835-width, 445-i*56, text)
        p.end()


def main():
    QApplication.setAttribute(Qt.AA_DisableHighDpiScaling)
    app = QApplication([])
    start = USER.GetForegroundWindow()
    w = Fixture()
    w.show()
    hwnd = int(w.winId())
    report = {'passed':False,'realMessagesSent':0}
    def own_window():
        pid = wintypes.DWORD()
        if (not USER.GetWindowThreadProcessId(hwnd, ctypes.byref(pid)) or pid.value != os.getpid()
                or not USER.IsWindow(hwnd) or USER.GetForegroundWindow() == hwnd):
            raise AssertionError('fixture not isolated')
    def fixture_capture():
        own_window()
        result = []
        w.snapshot.emit(result)
        return result[0]
    def run():
        times = []
        try:
            own_window()
            for i, text in enumerate(SEQUENCE):
                report['case'] = i
                c = vc.CanvasComposer(hwnd, TITLE, own_window)
                c.capture = fixture_capture
                c.verify_connection(allow_switch=False)
                t = time.perf_counter()
                image = c.prepare(text)
                assert w.typed == text and w.presses == i
                c.submit_verified(text,verified_image=image)
                assert w.typed == '' and w.presses == i+1 and w.sent == SEQUENCE[:i+1]
                times.append(round((time.perf_counter()-t)*1000))
            other = vc.CanvasComposer(hwnd, '不同目标', own_window)
            try:
                other.capture = fixture_capture
                other.verify_connection(allow_switch=False)
                raise AssertionError('wrong title accepted')
            except vc.WrongConversation:
                pass
            assert w.presses == len(SEQUENCE) and w.sent == SEQUENCE
            report.update(passed=True, medianMs=median(times), focusUnchanged=USER.GetForegroundWindow()==start)
        except Exception as exc:
            report['error'] = type(exc).__name__ + ' ' + str(exc)[:120]
        finally:
            report.update(buttonPresses=w.presses, fixtureMessages=len(w.sent))
            print(json.dumps(report,ensure_ascii=False),flush=True)
            app.quit()
    QTimer.singleShot(270,lambda:threading.Thread(target=run,daemon=True).start())
    QTimer.singleShot(55000,app.quit)
    app.exec()
    return 0 if report['passed'] else 1


if __name__ == '__main__':
    sys.exit(main())