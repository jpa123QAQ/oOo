"""Exercise the Windows UI Automation and Win32 bindings together.

Run on Windows with PyQt5 and the sender dependencies. The synthetic
sender keeps its own caller foreground and addresses the fixture through UIA.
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
    caller = QWidget() if '--wait-for-caller' in sys.argv else None
    if caller is not None:
        caller.setWindowTitle('oOo synthetic caller')
        caller.setGeometry(110, 110, 360, 140)
        caller.show()
    caller_hwnd = int(caller.winId()) if caller is not None else sender.current_foreground()
    # Do not activate the synthetic target on restore after the minimized
    # case. The foreground must stay with the caller throughout the test.
    window = QWidget(None, Qt.Tool | Qt.WindowDoesNotAcceptFocus)
    window.setWindowTitle('oOo Windows UI Automation fixture')
    window.setAttribute(Qt.WA_ShowWithoutActivating)
    window.setGeometry(110, 110, 360, 140)
    layout = QVBoxLayout(window)
    editor = QLineEdit()
    editor.setAccessibleName(name)
    send_button = QPushButton('发送')
    send_button.setEnabled(False)
    def changed(text):
        send_button.setEnabled(False)
        if text:
            # The real client can validate asynchronously after SetValue.
            QTimer.singleShot(220, lambda: send_button.setEnabled(editor.text() == text))
    editor.textChanged.connect(changed)
    submissions = []

    def submit():
        if editor.text():
            submissions.append(editor.text())
            editor.clear()

    send_button.clicked.connect(submit)
    # The fixture submits only through the button action.
    layout.addWidget(editor)
    layout.addWidget(send_button)
    window.show()
    hwnd = int(window.winId())

    def fixture_window(control):
        return control.ProcessId == os.getpid() and control.NativeWindowHandle == hwnd

    def find_windows(auto, chat=''):
        return [auto.ControlFromHandle(hwnd)] if chat == name else []

    identify_control = sender.composer_part

    def fixture_part(role, class_name, identifier, label):
        if role == 'EditControl' and class_name == 'QLineEdit':
            return 'editor'
        return identify_control(role, class_name, identifier, label)

    def run():
        result = {'passed': False, 'realMessagesSent': 0}
        messages = ['native-controls-1', '原生控件验证二', 'native-controls-3']
        try:
            # Qt 5 doesn't publish objectName as AutomationId. Map the
            # fixture's Qt class to the production editor predicate. Control
            # discovery, Value reads, HWND lookups and submission remain real.
            with patch.object(sender, 'genuine_wechat', fixture_window), \
                 patch.object(sender, 'wechat_windows', find_windows), \
                 patch.object(sender, 'composer_part', fixture_part):
                connection = sender.WeChatConnection()
                if caller is not None:
                    ui.invoke(lambda: (caller.raise_(), caller.activateWindow()))
                    deadline = time.monotonic() + 35
                    while sender.current_foreground() != caller_hwnd and time.monotonic() < deadline:
                        time.sleep(.025)
                assert caller_hwnd and caller_hwnd != hwnd
                assert sender.current_foreground() == caller_hwnd
                connection.connect(name)
                assert connection.mode == 'direct'
                assert sender.current_foreground() == caller_hwnd
                ui.invoke(lambda: editor.setText('existing fixture draft'))
                try:
                    connection.send('keep the existing draft')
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

                for index, message in enumerate(messages):
                    if index == 1:
                        ui.invoke(window.showMinimized)
                        assert ui.invoke(window.isMinimized)
                        connection.connect(name, allow_select=True)
                        assert ui.invoke(window.isMinimized)
                    connection.send(message)
                    if index == 1:
                        assert ui.invoke(window.isMinimized)
                        ui.invoke(lambda: sender.user32.ShowWindow(hwnd, 4))  # SW_SHOWNOACTIVATE
                        assert not ui.invoke(window.isMinimized)
                    assert ui.invoke(editor.text) == ''
                assert ui.invoke(lambda: submissions[:]) == messages
                assert sender.current_foreground() == caller_hwnd
            result.update(passed=True, fixtureSubmissions=len(messages), focusRestored=True,
                          backgroundConnection=True, invokedSend=True, delayedButton=True, minimizedRecovered=True,
                          draftPreserved=True, conversationRecovered=True)
        except Exception:
            result['error'] = traceback.format_exc()
        finally:
            print(json.dumps(result, ensure_ascii=True), flush=True)
            ui.invoke(lambda: app.exit(0 if result['passed'] else 1))

    QTimer.singleShot(150, lambda: threading.Thread(target=run, daemon=True).start())
    QTimer.singleShot(50000, lambda: app.exit(2))
    return app.exec()


if __name__ == '__main__':
    sys.exit(main())
