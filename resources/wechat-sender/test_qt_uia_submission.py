"""Exercise the Windows UI Automation and Win32 bindings together.

Run on Windows with PyQt5 and the sender dependencies. Only the fixture's
own background window can receive input.
"""
import json
import os
import sys
import threading
import time
import traceback
from unittest.mock import patch

from PyQt5.QtCore import QObject, Qt, QTimer, pyqtSignal
from PyQt5.QtWidgets import QApplication, QLineEdit, QPushButton, QVBoxLayout, QWidget
import windows_sender as sender


class MainThread(QObject):
    call = pyqtSignal(object)

    def __init__(self):
        super().__init__()
        self.call.connect(self.run, Qt.BlockingQueuedConnection)

    def run(self, action):
        action()

    def invoke(self, action):
        results = []
        self.call.emit(lambda: results.append(action()))
        return results[0]


def main():
    app = QApplication([])
    ui = MainThread()
    name = 'Synthetic Chat'
    window = QWidget()
    window.setWindowTitle('oOo Windows UI Automation fixture')
    window.setAttribute(Qt.WA_ShowWithoutActivating)
    window.setGeometry(-30000, -30000, 360, 140)
    layout = QVBoxLayout(window)
    editor = QLineEdit()
    editor.setAccessibleName(name)
    send_button = QPushButton('发送')
    send_button.setEnabled(False)
    editor.textChanged.connect(lambda text: send_button.setEnabled(bool(text)))
    submissions = []

    def submit():
        if editor.text():
            submissions.append(editor.text())
            editor.clear()

    send_button.clicked.connect(submit)
    editor.returnPressed.connect(submit)
    layout.addWidget(editor)
    layout.addWidget(send_button)
    editor.setFocus()
    foreground = sender.current_foreground()
    window.show()
    hwnd = int(window.winId())

    def fixture_window(control):
        return control.ProcessId == os.getpid() and control.NativeWindowHandle == hwnd

    def find_windows(auto):
        return [auto.ControlFromHandle(hwnd)]

    def is_fixture_editor(control):
        return control is not None and control.ProcessId == os.getpid() and control.ClassName == 'QLineEdit'

    def run():
        result = {'passed': False, 'realMessagesSent': 0}
        messages = ['native-controls-1', '原生控件验证二', 'native-controls-3']
        try:
            # Qt 5 doesn't publish objectName as AutomationId. Map the
            # fixture's Qt class to the production editor predicate. Control
            # discovery, Value reads, HWND lookups and submission remain real.
            with patch.object(sender, 'genuine_wechat', fixture_window), \
                 patch.object(sender, 'wechat_windows', find_windows), \
                 patch.object(sender, 'is_qt_chat_editor', is_fixture_editor):
                connection = sender.WeChatConnection()
                def wait_minimized(expected):
                    deadline = time.monotonic() + 2
                    while bool(sender.user32.IsIconic(hwnd)) != expected and time.monotonic() < deadline:
                        time.sleep(.025)
                    assert bool(sender.user32.IsIconic(hwnd)) == expected
                    assert sender.current_foreground() == foreground

                sender.user32.ShowWindowAsync.argtypes = [sender.wintypes.HWND, sender.ctypes.c_int]
                sender.user32.IsIconic.argtypes = [sender.wintypes.HWND]
                assert sender.user32.ShowWindowAsync(hwnd, sender.SW_SHOWMINNOACTIVE)
                wait_minimized(True)
                try:
                    connection.connect(name)
                except sender.ClientUnavailable as error:
                    assert error.reason == 'window-unavailable'
                else:
                    raise AssertionError('Passive connection restored a minimized window')
                wait_minimized(True)
                try:
                    connection.connect('Different synthetic chat', prepare_background=True)
                except sender.ClientUnavailable as error:
                    assert error.reason == 'conversation-mismatch'
                else:
                    raise AssertionError('Background connection accepted a different conversation')
                wait_minimized(True)
                connection.connect(name, prepare_background=True)
                wait_minimized(False)
                ui.invoke(lambda: editor.setText('existing fixture draft'))
                try:
                    connection.send('keep the existing draft', foreground)
                except ValueError:
                    assert ui.invoke(editor.text) == 'existing fixture draft'
                    assert ui.invoke(lambda: not submissions)
                else:
                    raise AssertionError('An existing draft was accepted for submission')
                ui.invoke(editor.clear)
                ui.invoke(lambda: editor.setAccessibleName('Other synthetic chat'))
                try:
                    connection.controls(name)
                except sender.ClientUnavailable as error:
                    assert error.reason == 'conversation-mismatch'
                else:
                    raise AssertionError('A changed conversation passed verification')
                ui.invoke(lambda: editor.setAccessibleName(name))
                connection.controls(name)

                for message in messages:
                    connection.send(message, foreground)
                    assert connection.focus_preserved
                    assert ui.invoke(editor.text) == ''
                assert ui.invoke(lambda: submissions[:]) == messages
                assert sender.current_foreground() == foreground
            result.update(passed=True, fixtureSubmissions=len(messages), foregroundPreserved=True,
                          backgroundConnection=True, failedAttemptRestoredMinimizedState=True,
                          draftPreserved=True, conversationRecovered=True)
        except Exception:
            result['error'] = traceback.format_exc()
        finally:
            print(json.dumps(result, ensure_ascii=True), flush=True)
            ui.invoke(lambda: app.exit(0 if result['passed'] else 1))

    QTimer.singleShot(150, lambda: threading.Thread(target=run, daemon=True).start())
    QTimer.singleShot(30000, lambda: app.exit(2))
    return app.exec()


if __name__ == '__main__':
    sys.exit(main())
