"""Optional Windows/Qt integration test. Requires PyQt5 in the test environment.

Runs production sender input, focus scope, Return and receipt code against an
isolated offscreen Qt window. Never enumerates or touches WeChat. The fixture
routes Return through a Qt window shortcut; this verifies the Qt mechanism,
not compatibility or delivery in a particular WeChat release.
"""
import ctypes
from ctypes import wintypes
from contextlib import nullcontext
import json
import os
from pathlib import Path
import statistics
import sys
import threading
import time
import traceback

from PyQt5.QtCore import QEvent, QObject, QTimer, Qt, QT_VERSION_STR, pyqtSignal
from PyQt5.QtGui import QKeySequence, QTextCursor
from PyQt5.QtWidgets import QApplication, QWidget, QTextEdit, QVBoxLayout, QShortcut
import windows_sender as sender

app = QApplication([])
class Bridge(QObject):
    call = pyqtSignal(object)
bridge = Bridge()
bridge.call.connect(lambda action: action(), Qt.BlockingQueuedConnection)
def ui(action):
    result = []
    bridge.call.emit(lambda: result.append(action()))
    return result[0]

class Editor(QTextEdit):
    def event(self, event):
        if event.type() == QEvent.ShortcutOverride and event.key() == Qt.Key_Return:
            event.ignore()
            return False
        return super().event(event)

window = QWidget()
window.setWindowTitle('oOo isolated submit fixture')
window.setAttribute(Qt.WA_ShowWithoutActivating)
window.move(-30000, -30000)
window.resize(360, 180)
editor = Editor()
QVBoxLayout(window).addWidget(editor)
editor.setFocus()
submissions = []
shortcut = QShortcut(QKeySequence('Return'), window)
shortcut.activated.connect(lambda: (submissions.append(editor.toPlainText()), editor.clear()))
initial_foreground = sender.current_foreground()
window.show()
hwnd = int(window.winId())
foregrounds = set()
monitor = QTimer()
monitor.timeout.connect(lambda: foregrounds.add(sender.current_foreground()))
monitor.start(5)

class FixtureWindow:
    NativeWindowHandle = hwnd
    ProcessId = os.getpid()
class Pattern:
    @property
    def Value(self): return ui(editor.toPlainText)
class FixtureEditor:
    Name = 'isolated fixture'
    ClassName = 'mmui::ChatInputField'
    AutomationId = 'chat_input_field'
    @property
    def HasKeyboardFocus(self): return ui(editor.hasFocus)
    def GetTopLevelControl(self): return FixtureWindow()
    def GetValuePattern(self): return Pattern()
    def GetLegacyIAccessiblePattern(self): return Pattern()
class FixtureButton:
    IsEnabled = True
    def GetTopLevelControl(self): return FixtureWindow()
fixture_editor, fixture_button = FixtureEditor(), FixtureButton()

def run():
    result = {'passed': False, 'qt': QT_VERSION_STR, 'realMessagesSent': 0, 'wechatEnumerated': False, 'checks': []}
    original_scope = sender.background_submission_scope
    try:
        # Only replace identity discovery: input, shortcut submission, HWND /
        # thread checks, current-value reads and receipt handling are real.
        sender.genuine_wechat = lambda control: control.NativeWindowHandle == hwnd and control.ProcessId == os.getpid()
        connection = sender.WeChatConnection()
        connection.controls = lambda chat: (fixture_editor, fixture_button)
        connection.chat = fixture_editor.Name
        sender.background_submission_scope = lambda *_args, **_kwargs: nullcontext()
        try:
            connection.send('baseline-draft', initial_foreground)
            raise AssertionError('Baseline unexpectedly submitted')
        except sender.SubmissionUnknown:
            assert not ui(lambda: list(submissions))
            assert 'baseline-draft' in ui(editor.toPlainText)
            result['checks'].append('Legacy Return-only path reproduced an unsent draft')
        finally:
            sender.background_submission_scope = original_scope
        ui(editor.clear)
        connection.chat = fixture_editor.Name
        messages = ['candidate-one', '候选验证二', '第一行\n第二行'] + [f'repeat-{i}' for i in range(8)]
        durations = []
        for text in messages:
            result['fixtureCase'] = text
            start = time.perf_counter()
            connection.send(text, initial_foreground)
            durations.append(round((time.perf_counter() - start) * 1000, 1))
            assert ui(editor.toPlainText) == ''
            # Qt restores its state on its event loop, after the native reply.
            end = time.monotonic() + 1
            while ui(window.isActiveWindow) and time.monotonic() < end: time.sleep(.01)
            assert not ui(window.isActiveWindow)
        assert ui(lambda: list(submissions)) == messages
        # Qt 5.15.2 drops surrogate WM_CHAR units; newer clients may support
        # them. Either exact readback must succeed, or submission must be
        # refused. Never treat missing emoji as an acceptable text match.
        try:
            connection.send('emoji-🙂', initial_foreground)
            assert ui(lambda: submissions[-1]) == 'emoji-🙂'
            result['emojiReadback'] = 'exact'
        except ValueError as error:
            assert not isinstance(error, sender.SubmissionUnknown)
            assert ui(lambda: list(submissions)) == messages
            result['emojiReadback'] = 'unsupported input refused before submission'
            ui(editor.clear)
        assert not any(value != initial_foreground for value in foregrounds)
        result.update(passed=True, fixtureSubmissions=len(messages), foregroundPreserved=True,
                      internalFocusRestored=True, latencyMs={'median': statistics.median(durations), 'max': max(durations)})
        result['checks'].extend(['Full production path submits each supported fixture draft exactly once', 'Chinese and multiline text preserved; incomplete emoji input never submitted', 'Foreground and cursor-free background operation', 'Internal Qt focus restored after every receipt'])
    except Exception:
        result['error'] = traceback.format_exc()
        result['fixtureDraft'] = ui(editor.toPlainText)
        result['fixtureSubmissions'] = ui(lambda: list(submissions))
    finally:
        sender.background_submission_scope = original_scope
        target = Path(sys.argv[1]) if len(sys.argv) > 1 else Path('qt-submission-result.json')
        target.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
        print(json.dumps(result, ensure_ascii=True), flush=True)
        ui(lambda: app.exit(0 if result['passed'] else 1))

QTimer.singleShot(150, lambda: threading.Thread(target=run, daemon=True).start())
QTimer.singleShot(35000, lambda: app.exit(2))
sys.exit(app.exec())
