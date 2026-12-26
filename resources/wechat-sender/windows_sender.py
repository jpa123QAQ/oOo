"""Local text sender. Uses only the exact current WeChat conversation's UIA controls."""
from __future__ import annotations
import ctypes
from ctypes import wintypes
import json
import hashlib
import os
import sys
import re
import time
from collections import deque
from contextlib import contextmanager

# uiautomation sets its own signatures on the shared ctypes.windll.
# Keep sender bindings private so the modules cannot change each other.
user32 = ctypes.WinDLL('user32')
kernel32 = ctypes.WinDLL('kernel32')

UIA_CHILDREN = 2
UIA_DESCENDANTS = 4
UIA_INVOKE_PATTERN = 10000
UIA_VALUE_PATTERN = 10002
UIA_SELECTION_ITEM_PATTERN = 10010
UIA_LEGACY_PATTERN = 10018
MSAA_READONLY = 0x40
MSAA_TEXT = 0x2A
DRAFT_CHECK_INTERVAL = .025
CHAT_POPOUT_CLASS = 'mmui::FramelessMainWindow'


class SubmissionUnknown(ValueError):
    pass


class SubmissionNotAttempted(ValueError):
    pass


class WeChatClientChanged(ValueError):
    pass


class ClientUnavailable(ValueError):
    def __init__(self, reason, message):
        super().__init__(message)
        self.reason = reason


def require_client_window(window):
    hwnd = window.NativeWindowHandle
    for name in ('IsWindowVisible', 'IsIconic', 'IsWindowEnabled'):
        getattr(user32, name).argtypes = [wintypes.HWND]
    if not hwnd or not user32.IsWindowVisible(hwnd) or user32.IsIconic(hwnd):
        raise ClientUnavailable('window-unavailable', '当前微信窗口状态无法后台发送，草稿已保留。')
    if not user32.IsWindowEnabled(hwnd):
        raise ClientUnavailable('window-unavailable', '微信主窗口暂不可操作，草稿已保留。')


@contextmanager
def prepared_window(window, foreground, requested):
    """Only restore a minimized client for an explicit connect or send action."""
    hwnd = window.NativeWindowHandle
    for name in ('IsIconic', 'IsWindowVisible', 'IsWindowEnabled', 'IsWindow'):
        getattr(user32, name).argtypes = [wintypes.HWND]
    if not requested or not hwnd or not user32.IsIconic(hwnd):
        yield False
        return
    pid = window.ProcessId
    if (not foreground or foreground == hwnd or not genuine_wechat(window)
            or not user32.IsWindowVisible(hwnd) or not user32.IsWindowEnabled(hwnd)):
        raise ClientUnavailable('window-unavailable', '微信窗口暂时无法在后台恢复，草稿已保留。')
    user32.ShowWindowAsync.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int,
                                    ctypes.c_int, ctypes.c_int, wintypes.UINT]
    user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    # HWND_BOTTOM, NOSIZE | NOMOVE | NOACTIVATE | ASYNCWINDOWPOS.
    def keep_behind():
        return user32.SetWindowPos(hwnd, 1, 0, 0, 0, 0, 0x4013)
    assert_foreground(foreground)
    if not keep_behind() or not user32.ShowWindowAsync(hwnd, 4):  # SW_SHOWNOACTIVATE
        raise ClientUnavailable('window-unavailable', '微信窗口尚未响应，草稿已保留。')
    try:
        deadline = time.monotonic() + .8
        while user32.IsIconic(hwnd) and time.monotonic() < deadline:
            assert_foreground(foreground)
            time.sleep(DRAFT_CHECK_INTERVAL)
        assert_foreground(foreground)
        if user32.IsIconic(hwnd) or not keep_behind():
            raise ClientUnavailable('window-unavailable', '微信窗口未能恢复，草稿已保留。')
        yield True
    finally:
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value == pid and current_foreground() == foreground and not user32.IsIconic(hwnd):
            user32.ShowWindowAsync(hwnd, 7)  # SW_SHOWMINNOACTIVE
            deadline = time.monotonic() + .4
            while not user32.IsIconic(hwnd) and time.monotonic() < deadline and current_foreground() == foreground:
                time.sleep(DRAFT_CHECK_INTERVAL)


def descendants(control, depth=20, limit=1600, skip_sessions=False):
    queue = deque([(control, 0)])
    count = 0
    while queue and count < limit:
        current, level = queue.popleft()
        count += 1
        yield current
        if level < depth:
            try:
                parts = str(current.AutomationId).lower().split('.')
                if any(part in parts for part in ('message_list', 'chat_message_list', 'history_list')):
                    continue
                if skip_sessions and any(part in parts for part in ('session_list', 'chat_session_list')):
                    continue
                queue.extend((child, level + 1) for child in current.GetChildren())
            except Exception:
                continue


def genuine_wechat(control):
    kernel = kernel32
    kernel.OpenProcess.argtypes = [ctypes.c_ulong, ctypes.c_int, ctypes.c_ulong]
    kernel.OpenProcess.restype = ctypes.c_void_p
    kernel.QueryFullProcessImageNameW.argtypes = [ctypes.c_void_p, ctypes.c_ulong, ctypes.c_wchar_p, ctypes.POINTER(ctypes.c_ulong)]
    kernel.CloseHandle.argtypes = [ctypes.c_void_p]
    handle = kernel.OpenProcess(0x1000, False, control.ProcessId)
    if not handle:
        return False
    try:
        buffer = ctypes.create_unicode_buffer(32768)
        size = ctypes.c_ulong(len(buffer))
        return bool(kernel.QueryFullProcessImageNameW(handle, 0, buffer, ctypes.byref(size))) and os.path.basename(buffer.value).lower() in {'weixin.exe', 'wechat.exe'}
    finally:
        kernel.CloseHandle(handle)


class MatchingDraft(SubmissionNotAttempted):
    pass


class WeChatConnection:
    def __init__(self):
        self.chat = ''
        self.client_pid = None
        self.client_hwnd = None
        self.mode = None
        self.canvas = False
        self.staged = None
        self.confirmation = None
        self.confirming = None

    def review_draft(self, text, signature):
        identity = (self.client_pid, self.client_hwnd, self.chat,
                    hashlib.sha256(text.encode('utf8')).digest(), signature)
        if self.confirming is not None:
            if self.confirming[0] != identity or time.monotonic() >= self.confirming[1]:
                raise SubmissionNotAttempted('微信草稿、窗口或会话已变化，请重新核对。')
            return
        self.confirmation = (identity, time.monotonic()+30)
        raise MatchingDraft('微信已有相符草稿。请核对收件人和内容，确认后直接发送已有草稿。')

    def window(self, auto):
        if self.client_hwnd:
            window = auto.ControlFromHandle(self.client_hwnd)
            if (window is None or not genuine_wechat(window)
                    or window.ProcessId != self.client_pid or window.NativeWindowHandle != self.client_hwnd):
                raise WeChatClientChanged('微信窗口已更换，草稿已保留。')
            return window
        windows = wechat_windows(auto, self.chat)
        if len(windows) != 1:
            raise ClientUnavailable('window-unavailable', '暂时无法唯一确认微信聊天窗口，草稿已保留。')
        return windows[0]

    def controls(self, chat):
        import uiautomation as auto
        return self.read_composer(auto, self.window(auto), chat)

    def read_composer(self, auto, window, chat):
        require_client_window(window)
        editors, buttons, headers = composer_controls(auto, window)
        if not editors and not buttons:
            raise ClientUnavailable('composer-not-exposed', '只检测到微信窗口。请在微信打开目标聊天，保持窗口可见后重试。文字已保留，未发送。')
        if len(editors) != 1 or not control_belongs_to_window(editors[0], window):
            raise ClientUnavailable('controls-unavailable', '当前微信未提供可核对的聊天输入框，草稿已保留。')
        editor = editors[0]
        editor_name = str(editor.Name or '').strip()
        cleaned_name = clean_chat(editor_name)
        header_matches = (len(headers) == 1 and control_belongs_to_window(headers[0], window)
                          and str(headers[0].Name).strip() == chat)
        placeholder = cleaned_name.casefold() in EDITOR_NAMES
        if placeholder and not headers:
            matches = window.ClassName == CHAT_POPOUT_CLASS and window.Name == chat
        elif placeholder:
            matches = header_matches
        else:
            matches = chat in (editor_name, cleaned_name) and (not headers or header_matches)
        if not matches:
            raise ClientUnavailable('conversation-mismatch', '暂时无法核对微信收件会话，草稿已保留。')
        if not editor.IsEnabled or value_pattern(editor) is None:
            raise ClientUnavailable('controls-unavailable', '当前微信输入框无法后台写入，草稿已保留。')
        button = buttons[0] if len(buttons) == 1 and control_belongs_to_window(buttons[0], window) else None
        return editor, button

    def select_chat(self, auto, window, chat, foreground, preflight=None):
        # Only select a unique, identified session with an accessible action.
        # A session list that is unavailable cannot be navigated by guessing.
        rows = [
            row for row in descendants(window, depth=30)
            if row.ControlTypeName == 'ListItemControl'
            and (row.ClassName == 'mmui::ChatSessionCell' or any(
                part.startswith('session_item_') for part in automation_id_parts(row.AutomationId)))
            and str(row.Name).split('\n', 1)[0].strip() == chat
            and not row.IsOffscreen and row.IsEnabled
            and control_belongs_to_window(row, window)
        ]
        if not rows and preflight is not None and preflight.reason != 'conversation-mismatch':
            raise preflight
        if len(rows) != 1:
            raise ClientUnavailable('conversation-mismatch', '暂时无法在后台定位该微信会话，草稿已保留。')
        editors, _, _ = composer_controls(auto, window)
        if any(nonempty_draft_values(editor) for editor in editors):
            raise SubmissionNotAttempted('微信当前会话有草稿，已保留。')
        action = selection_action(rows[0])
        if action is None:
            raise ClientUnavailable('controls-unavailable', '当前微信不支持后台选择此会话，草稿已保留。')
        assert_foreground(foreground)
        action(waitTime=0)
        assert_foreground(foreground)
        deadline = time.monotonic() + 1.0
        while True:
            try:
                return self.controls(chat)
            except ClientUnavailable:
                if time.monotonic() >= deadline:
                    raise
            time.sleep(DRAFT_CHECK_INTERVAL)
            assert_foreground(foreground)

    def locate(self, window, chat, foreground, allow_select):
        import uiautomation as auto
        # A newly restored Qt window can publish its outer frame several
        # ticks before the actual controls. Only repeat discovery, never an action.
        delays = (0, .06, .14, .25)
        for attempt, delay in enumerate(delays):
            if delay:
                time.sleep(delay)
                assert_foreground(foreground)
                window = self.window(auto)
            try:
                editor, button = self.read_composer(auto, window, chat)
                if allow_select and attempt + 1 < len(delays) and button_action(button) is None:
                    continue
                return editor, button
            except ClientUnavailable as error:
                if not allow_select or error.reason == 'window-unavailable':
                    raise
                # A painted Qt chat with no accessible controls on consecutive
                # probes can go to the verified canvas without waiting 390 ms.
                canvas_ready = (attempt >= 1 and error.reason == 'composer-not-exposed'
                                and re.fullmatch(r'Qt[0-9]+QWindowIcon', str(window.ClassName)))
                if canvas_ready or error.reason == 'conversation-mismatch' or attempt + 1 == len(delays):
                    if window.ClassName == CHAT_POPOUT_CLASS:
                        raise
                    return self.select_chat(auto, window, chat, foreground, error)

    def connect(self, chat, allow_select=False):
        import uiautomation as auto
        if not isinstance(chat, str) or not chat.strip() or len(chat) > 256:
            raise ValueError('会话名称无效。')
        canvas_hint = ((self.client_pid, self.client_hwnd)
                       if self.canvas and self.mode == 'direct' and self.chat == chat else None)
        self.chat, self.client_pid, self.client_hwnd, self.mode = chat, None, None, None
        self.canvas = False
        window = self.window(auto)
        foreground = current_foreground()
        self.client_pid, self.client_hwnd, self.mode = window.ProcessId, window.NativeWindowHandle, 'window'
        with prepared_window(window, foreground, allow_select) as restored:
            if restored:
                window = self.window(auto)
            require_client_window(window)
            # A prior match only selects the first verification method. Still
            # inspect a new frame and never search, type or click in this probe.
            if (canvas_hint == (window.ProcessId, window.NativeWindowHandle) and not restored
                    and re.fullmatch(r'Qt[0-9]+QWindowIcon', str(window.ClassName))):
                try:
                    self.visual_action(window, foreground, allow_switch=False)
                except ClientUnavailable:
                    if not allow_select:
                        raise
                    # Fall back to normal discovery without a draft.
                else:
                    assert_foreground(foreground)
                    self.canvas, self.mode = True, 'direct'
                    return '已核对微信当前聊天，可后台发送。'
            try:
                _, button = self.locate(window, chat, foreground, allow_select)
                direct = button_action(button) is not None
            except ClientUnavailable as error:
                # A visible Qt surface can be checked without selecting a chat,
                # changing focus or writing anything. An explicit user request
                # is still required for any navigation.
                if (error.reason != 'composer-not-exposed'
                        or not re.fullmatch(r'Qt[0-9]+QWindowIcon', str(window.ClassName))):
                    raise
                self.visual_action(window, foreground, allow_switch=allow_select)
                self.canvas = True
                direct = True
            assert_foreground(foreground)
        self.mode = 'direct' if direct else 'draft'
        if self.mode == 'draft':
            raise ClientUnavailable('controls-unavailable', '当前微信未提供可后台调用的发送按钮，草稿已保留。')
        return '已核对微信当前聊天，可后台发送。' if self.canvas else '已连接微信，可后台发送。'

    def visual_action(self, window, foreground, text=None, *, allow_switch=False, attachment=None):
        from visual_composer import CanvasComposer, VisualUnavailable, WrongConversation, PendingSubmission
        hwnd, pid = self.client_hwnd, self.client_pid
        owner = wintypes.DWORD()
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]

        def guard():
            # Qt may transiently return a null foreground while its editor or
            # native file picker receives focus. Never target another process.
            active = current_foreground()
            if active != foreground:
                deadline = time.monotonic() + .36
                while active != foreground and time.monotonic() < deadline:
                    time.sleep(.03)
                    active = current_foreground()
                assert_foreground(foreground)
            if (not user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
                    or owner.value != pid or not user32.IsWindowVisible(hwnd)
                    or user32.IsIconic(hwnd) or not user32.IsWindowEnabled(hwnd)):
                raise WeChatClientChanged('微信窗口已变化，已停止本次操作。')

        if (window.ProcessId != pid or window.NativeWindowHandle != hwnd or not genuine_wechat(window)
                or not re.fullmatch(r'Qt[0-9]+QWindowIcon', str(window.ClassName))):
            raise WeChatClientChanged('微信窗口已变化，草稿已保留。')
        composer = CanvasComposer(hwnd, self.chat, guard)
        try:
            if attachment is not None:
                from attachments import send_attachment
                return send_attachment(composer, attachment)
            if text is None:
                composer.verify_connection(allow_switch=allow_switch)
                return '微信会话已连接'
            # A new explicit send can resume our own interrupted draft only.
            # Never retype, consume an unrelated draft or retry after a click.
            key = (pid, hwnd, self.chat, hashlib.sha256(text.encode('utf-8')).digest())
            pending, self.staged = self.staged, None
            snapshot = composer.inspect()
            from visual_composer import enabled
            if enabled(composer.frame.button(snapshot)):
                if not self.confirming and pending and pending[0] == key and time.monotonic() < pending[1]:
                    return composer.submit_verified(text)
                signature = composer.existing_text(snapshot, text)
                if signature is None:
                    raise SubmissionNotAttempted('微信有其他草稿，或内容无法完整核对。已保留原内容，未发送。')
                self.review_draft(text, signature)
                return composer.submit_verified(text, verified_image=snapshot)
            if self.confirming:
                raise SubmissionNotAttempted('微信草稿已消失或发送按钮未启用，未重复写入。')
            typed = composer.prepare(text, initial=snapshot)
            return composer.submit_verified(text, verified_image=typed)
        except PendingSubmission as error:
            self.chat = ''
            self.mode = None
            raise SubmissionUnknown(str(error)) from error
        except WrongConversation as error:
            raise ClientUnavailable('conversation-mismatch', str(error)) from error
        except VisualUnavailable as error:
            raise ClientUnavailable('controls-unavailable', str(error)) from error
        except (OSError, ImportError, RuntimeError) as error:
            raise ClientUnavailable('controls-unavailable', '微信画面识别暂不可用，请检查中文文字识别组件和微信草稿。') from error
        finally:
            if (getattr(composer, 'typed', False)
                    and not getattr(composer, 'submission_started', False)):
                self.staged = (key, time.monotonic() + 60)

    def status(self):
        if not self.chat:
            raise WeChatClientChanged('微信连接已断开。')
        if self.canvas:
            import uiautomation as auto
            window = self.window(auto)
            # A minimized chat has no readable canvas. Keep the binding but
            # never restore, switch threads or claim readiness on a heartbeat.
            if user32.IsIconic(window.NativeWindowHandle):
                raise ClientUnavailable('window-unavailable', '微信已最小化，连接已保留。发送时会在后台重新核对会话。')
            return self.visual_action(window, current_foreground())
        _, button = self.controls(self.chat)
        self.mode = 'direct' if button_action(button) else 'draft'
        if self.mode != 'direct':
            raise ClientUnavailable('controls-unavailable', '微信后台发送控件暂不可用。')
        return '微信会话已连接'

    def wait_for_value(self, text, foreground, timeout):
        deadline, matches = time.monotonic() + timeout, 0
        expected = {text} if text else set()
        while True:
            assert_foreground(foreground)
            editor, button = self.controls(self.chat)
            matches = matches + 1 if nonempty_draft_values(editor) == expected else 0
            if matches >= 2:
                if not text or (button is not None and button.IsEnabled and not button.IsOffscreen
                                and button_action(button) is not None):
                    return editor, button
            if time.monotonic() >= deadline:
                if text and matches >= 2:
                    raise SubmissionNotAttempted('微信发送按钮未就绪，未提交。请核对微信中的草稿。')
                raise ValueError('微信输入框未能确认当前草稿状态。')
            # Keep both independent reads, poll sooner after a first match.
            time.sleep(.014 if matches == 1 else DRAFT_CHECK_INTERVAL)

    def send(self, text, attachment=None, *, confirm=False):
        previous, self.confirmation = self.confirmation, None
        if confirm and (not previous or attachment is not None or time.monotonic() >= previous[1]):
            raise SubmissionNotAttempted('草稿确认已失效，请重新核对。')
        self.confirming = previous if confirm else None
        try:
            return self._send(text, attachment)
        finally:
            self.confirming = None

    def _send(self, text, attachment=None):
        import uiautomation as auto
        if not self.chat or not self.client_hwnd:
            raise WeChatClientChanged('微信连接已断开。')
        if attachment is None:
            validate_draft(text)
            text = normalize_input(text)
        elif text is not None or not self.canvas or self.mode != 'direct':
            raise SubmissionNotAttempted('当前微信窗口不支持附件发送，请在微信主窗口打开目标聊天。')
        foreground = current_foreground()
        window = self.window(auto)
        with prepared_window(window, foreground, True) as restored:
            if restored:
                window = self.window(auto)
            if self.canvas:
                if restored:
                    # Wait for Qt to repaint the restored client area.
                    time.sleep(.18)
                return self.visual_action(window, foreground, text, attachment=attachment)
            return self.submit_to_window(window, text, foreground)

    def submit_to_window(self, window, text, foreground):
        try:
            _, button = self.locate(window, self.chat, foreground, True)
        except ClientUnavailable as error:
            if error.reason != 'window-unavailable':
                self.mode = 'window'
            raise
        self.mode = 'direct' if button_action(button) else 'draft'
        if self.mode != 'direct':
            raise ClientUnavailable('controls-unavailable', '当前微信未提供可后台调用的发送按钮，草稿已保留。')

        # Use fresh controls after selecting a session. Read both value channels
        # so stale or pre-existing client drafts are never overwritten.
        editor, button = self.controls(self.chat)
        writer = value_pattern(editor)
        if writer is None or button_action(button) is None:
            raise ClientUnavailable('controls-unavailable', '微信控件已变化，草稿已保留。')
        drafts = nonempty_draft_values(editor)
        if drafts:
            if drafts != {text}:
                raise SubmissionNotAttempted('微信输入框已有不同草稿，已保留原内容。')
            self.review_draft(text, 'uia')
        elif self.confirming:
            raise SubmissionNotAttempted('微信草稿已消失，未重复写入。')
        else:
            assert_foreground(foreground)
            writer.SetValue(text, waitTime=0)
            self.wait_for_value(text, foreground, 2.0)

        editor, button = self.controls(self.chat)
        action = button_action(button)
        if (action is None or not button.IsEnabled or button.IsOffscreen
                or nonempty_draft_values(editor) != {text}):
            raise SubmissionNotAttempted('微信控件或草稿已变化，本次发送已停止。')
        assert_foreground(foreground)
        try:
            if action(waitTime=0) is False:
                raise SubmissionUnknown('微信未返回可确认的发送结果。')
            self.wait_for_value('', foreground, 5.0)
        except Exception as error:
            self.chat = ''
            raise SubmissionUnknown('发送结果待核对，请勿重复发送。') from error
        return '已提交给微信客户端'


def clean_chat(value):
    return re.sub(r'(?:(?:长按|按住)鼠标\s*)?语音输入(?:文字)?$', '', str(value or '')).strip()


def is_send_label(value):
    normalized = str(value or '').strip().replace('（', '(').replace('）', ')')
    shortcut = r'&?s|(?:ctrl\s*\+\s*)?(?:enter|return|回车)|alt\s*\+\s*s'
    return bool(re.fullmatch(r'(?:发送|發送|傳送|send)(?:\s*\(\s*(?:' + shortcut + r')\s*\))?', normalized, flags=re.I))


EDITOR_IDS = {'chat_input_field', 'chat_input', 'message_input'}
SENDER_IDS = {'chat_send_button', 'send_message_button'}
HEADER_IDS = {'current_chat_name_label', 'chat_title', 'conversation_title'}
EDITOR_NAMES = {'', '聊天输入框', '消息输入框', '输入消息', '输入文字', 'type a message', 'message input'}


def automation_id_parts(identifier):
    return str(identifier or '').lower().split('.')


def editor_identity(class_name, identifier):
    return str(class_name or '').lower().startswith('mmui::chatinput') or any(
        part in EDITOR_IDS for part in automation_id_parts(identifier)
    )


def composer_part(role, class_name, identifier, name):
    leaf = automation_id_parts(identifier)[-1]
    if leaf in HEADER_IDS:
        return 'header'
    known_editor = editor_identity(class_name, identifier)
    if role in ('EditControl', 'DocumentControl') and (
        known_editor or (str(name or '').strip().casefold() in EDITOR_NAMES - {''}
                        and str(class_name) in ('QTextEdit', 'QPlainTextEdit', 'QLineEdit', 'RichEdit20W', 'RICHEDIT50W'))
    ):
        return 'editor'
    if role in ('CustomControl', 'PaneControl') and known_editor:
        return 'editor'
    if is_send_label(name) and (role == 'ButtonControl' or
                               (role in ('CustomControl', 'HyperlinkControl') and leaf in SENDER_IDS)):
        return 'send'
    return None


def uia_client(auto):
    return auto.uiautomation._AutomationClient.instance().IUIAutomation


def composer_in_controls(controls):
    parts = {'editor': [], 'send': [], 'header': []}
    for control in controls:
        try:
            if control.IsOffscreen:
                continue
            part = composer_part(control.ControlTypeName, control.ClassName, control.AutomationId, control.Name)
            if part is not None:
                parts[part].append(control)
        except Exception:
            # The provider may have detached this node while the window rebuilt.
            continue
    return parts['editor'], parts['send'], parts['header']


def unique_controls(controls):
    unique = {}
    for control in controls:
        try:
            runtime_id = tuple(control.GetRuntimeId())
        except Exception:
            runtime_id = ()
        key = ('uia', runtime_id) if runtime_id else ('object', id(control))
        unique.setdefault(key, control)
    return list(unique.values())


def unwrap_editor(controls):
    if len(controls) < 2:
        return controls
    try:
        editors = [control for control in controls if control.ControlTypeName in ('EditControl', 'DocumentControl')]
        if len(editors) != 1:
            return controls
        editor = editors[0]
        wrappers = {tuple(control.GetRuntimeId()) for control in controls if control is not editor}
        if () in wrappers:
            return controls
        parent = editor.GetParentControl()
        for _ in range(8):
            if parent is None:
                break
            wrappers.discard(tuple(parent.GetRuntimeId()))
            if not wrappers:
                return editors
            parent = parent.GetParentControl()
    except Exception:
        pass
    return controls


def native_child_roots(auto, window):
    hwnd = window.NativeWindowHandle
    if not isinstance(hwnd, int) or not hwnd:
        return
    callback_type = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    user32.EnumChildWindows.argtypes = [wintypes.HWND, callback_type, wintypes.LPARAM]
    user32.IsWindowVisible.argtypes = [wintypes.HWND]
    handles = []

    @callback_type
    def collect(handle, _):
        if user32.IsWindowVisible(handle):
            handles.append(handle)
        return len(handles) < 12

    user32.EnumChildWindows(hwnd, collect, 0)
    for handle in handles:
        try:
            child = auto.ControlFromHandle(handle)
            if child is not None and child.ProcessId == window.ProcessId:
                yield child
        except Exception:
            continue


def composer_controls(auto, window):
    # Fetch the small set of composer roles in a single UIA round trip.
    # Use the cached properties only for this search; draft values, titles and
    # enabled state at submission are read again from live UIA elements.
    cached = ([], [], [])
    try:
        client = uia_client(auto)
        ids = auto.PropertyId
        types = auto.ControlType
        edit = client.CreateOrCondition(
            client.CreatePropertyCondition(ids.ControlTypeProperty, types.EditControl),
            client.CreatePropertyCondition(ids.ControlTypeProperty, types.DocumentControl)
        )
        button = client.CreatePropertyCondition(ids.ControlTypeProperty, types.ButtonControl)
        caption = client.CreatePropertyCondition(ids.ControlTypeProperty, types.TextControl)
        label = client.CreatePropertyCondition(ids.ClassNameProperty, 'mmui::XTextView')
        condition = client.CreateOrCondition(client.CreateOrCondition(edit, button), client.CreateOrCondition(caption, label))
        for identifier in sorted(EDITOR_IDS | SENDER_IDS | HEADER_IDS):
            condition = client.CreateOrCondition(condition, client.CreatePropertyCondition(ids.AutomationIdProperty, identifier))
        role_names = {getattr(types, role): role for role in (
            'EditControl', 'DocumentControl', 'ButtonControl', 'TextControl',
            'CustomControl', 'PaneControl', 'HyperlinkControl',
        )}
        cache = client.CreateCacheRequest()
        for property_id in (ids.ControlTypeProperty, ids.NameProperty, ids.IsOffscreenProperty,
                            ids.ClassNameProperty, ids.AutomationIdProperty):
            cache.AddProperty(property_id)
        hits = window.Element.FindAllBuildCache(UIA_DESCENDANTS, condition, cache)
        parts = {'editor': [], 'send': [], 'header': []}
        for index in range(hits.Length):
            hit = hits.GetElement(index)
            if hit.CachedIsOffscreen:
                continue
            part = composer_part(role_names.get(hit.CachedControlType), hit.CachedClassName, hit.CachedAutomationId, hit.CachedName)
            if part is not None:
                parts[part].append(auto.Control.CreateControlFromElement(hit))
        editors, buttons, headers = parts['editor'], parts['send'], parts['header']
        if len(editors) == len(buttons) == len(headers) == 1:
            return editors, buttons, headers
        cached = (editors, buttons, headers)
    except Exception:
        # Older providers may not expose the same roles to cached UIA queries.
        pass

    controls = list(descendants(window, depth=30, skip_sessions=True))
    if len(controls) <= 2:
        fresh = auto.ControlFromHandle(window.NativeWindowHandle)
        if fresh is not None:
            controls = list(descendants(fresh, depth=30, skip_sessions=True))
    main = composer_in_controls(controls)
    if len(main[0]) == len(main[1]) == len(main[2]) == 1:
        return main
    # A single WeChat window can publish its title, editor and button through
    # different native child surfaces. Only merge child roots of this HWND.
    portions = [main, cached]
    for child in native_child_roots(auto, window):
        portions.append(composer_in_controls(descendants(child, depth=22, limit=500, skip_sessions=True)))
    editors, buttons, headers = (
        unique_controls(control for portion in portions for control in portion[index]) for index in range(3)
    )
    return unwrap_editor(editors), buttons, headers


def wechat_windows(auto, chat=''):
    root = auto.GetRootControl()
    windows = None
    try:
        client = uia_client(auto)
        ids = auto.PropertyId
        condition = client.CreatePropertyCondition(ids.ClassNameProperty, 'mmui::MainWindow')
        for name in ('微信', 'Weixin', 'WeChat'):
            name_is = client.CreatePropertyCondition(ids.NameProperty, name)
            condition = client.CreateOrCondition(condition, name_is)
        if chat:
            popout = client.CreateAndCondition(
                client.CreatePropertyCondition(ids.ClassNameProperty, CHAT_POPOUT_CLASS),
                client.CreatePropertyCondition(ids.NameProperty, chat),
            )
            condition = client.CreateOrCondition(condition, popout)
        hits = root.Element.FindAll(UIA_CHILDREN, condition)
        if hits and hits.Length:
            windows = [auto.Control.CreateControlFromElement(hits.GetElement(index)) for index in range(hits.Length)]
    except Exception:
        pass
    candidates, popouts = [], []
    for control in windows if windows is not None else root.GetChildren():
        try:
            if control.ClassName == CHAT_POPOUT_CLASS:
                if chat and control.Name == chat and not control.IsOffscreen and genuine_wechat(control):
                    popouts.append(control)
            elif (control.Name in ('微信', 'Weixin', 'WeChat') or str(control.ClassName).startswith('mmui::MainWindow')) and genuine_wechat(control):
                candidates.append(control)
        except Exception:
            continue
    main = [control for control in candidates if control.ClassName == 'mmui::MainWindow']
    if len(main) == 1:
        candidates = main
    elif len(candidates) > 1:
        # History/search windows share WeChat's process and Qt window class.
        # Only the real chat shell contains the MainView navigation root.
        candidates = [window for window in candidates if any(str(c.AutomationId) == 'MainView' for c in descendants(window, depth=4, limit=80))]
    if len(candidates) == 1:
        popouts = [control for control in popouts if control.ProcessId == candidates[0].ProcessId]
    return popouts if popouts and len(candidates) <= 1 else candidates


def normalize_input(value):
    # Normalize only representations of line breaks, never trim user text.
    return value.replace('\r\n', '\n').replace('\r', '\n').replace('\u2029', '\n').replace('\u2028', '\n')


def validate_draft(text):
    if not isinstance(text, str) or not text.strip() or '\x00' in text or len(text.encode('utf-8')) > 10000:
        raise ValueError('消息不能为空，最多 10000 个 UTF-8 字节。')


def current_foreground():
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    return user32.GetForegroundWindow()


def root_window_handle(handle):
    if not isinstance(handle, int) or not handle:
        return handle
    user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
    user32.GetAncestor.restype = wintypes.HWND
    return user32.GetAncestor(handle, 2) or handle  # GA_ROOT


def control_belongs_to_window(control, window):
    try:
        handle = control.GetTopLevelControl().NativeWindowHandle
        return (control.ProcessId == window.ProcessId and bool(handle)
                and root_window_handle(handle) == root_window_handle(window.NativeWindowHandle))
    except Exception:
        return False


def assert_foreground(expected):
    if expected is not None and current_foreground() != int(expected):
        raise ValueError('当前操作窗口已切换，已停止提交，请检查微信草稿。')


def read_input_values(editor):
    values = []
    for getter in (editor_value_pattern, lambda item: item.GetLegacyIAccessiblePattern()):
        try:
            pattern = getter(editor)
            if pattern is not None:
                value = pattern.Value
                if value is None or isinstance(value, str):
                    values.append(value or '')
        except Exception:
            continue
    if not values:
        raise ValueError('当前微信输入框无法读取草稿，已停止发送。')
    return values


def nonempty_draft_values(editor):
    return {normalize_input(value) for value in read_input_values(editor) if value}


def editor_value_pattern(editor):
    getter = getattr(editor, 'GetValuePattern', None)
    return getter() if getter is not None else editor.GetPattern(UIA_VALUE_PATTERN)


def value_pattern(editor):
    # On MSAA-backed Qt controls the translated UIA SetValue may activate
    # the window. Use the editor's own writable text interface when present.
    legacy = action_pattern(editor, 'GetLegacyIAccessiblePattern', UIA_LEGACY_PATTERN)
    try:
        if legacy is not None and legacy.Role == MSAA_TEXT:
            return None if int(legacy.State) & MSAA_READONLY else legacy
    except Exception:
        pass
    try:
        pattern = editor_value_pattern(editor)
        if pattern is not None and getattr(pattern, 'IsReadOnly', False) is not True:
            return pattern
    except Exception:
        pass
    try:
        return legacy if legacy is not None and not (int(legacy.State or 0) & MSAA_READONLY) else None
    except Exception:
        return None


def action_pattern(control, name, pattern_id):
    if control is None:
        return None
    try:
        getter = getattr(control, name, None)
        return getter() if getter is not None else control.GetPattern(pattern_id)
    except Exception:
        return None


def button_action(button):
    legacy = action_pattern(button, 'GetLegacyIAccessiblePattern', UIA_LEGACY_PATTERN)
    try:
        if legacy is not None and str(legacy.DefaultAction or '').strip().casefold() in (
                'press', 'click', '按下', '按动', '按', '点击', '单击', '发送'):
            return legacy.DoDefaultAction
    except Exception:
        pass
    invoke = action_pattern(button, 'GetInvokePattern', UIA_INVOKE_PATTERN)
    return invoke.Invoke if invoke is not None else None


def selection_action(row):
    invoke = action_pattern(row, 'GetInvokePattern', UIA_INVOKE_PATTERN)
    if invoke is not None:
        return invoke.Invoke
    selected = action_pattern(row, 'GetSelectionItemPattern', UIA_SELECTION_ITEM_PATTERN)
    return selected.Select if selected is not None else None


def run():
    # Never log message text. Only protocol results are written to stdout.
    connection = WeChatConnection()
    print(json.dumps({'ready': True, 'protocol': 2, 'processId': os.getpid()}), flush=True)
    for line in sys.stdin.buffer:
        request_id = None
        method = None
        try:
            if len(line) > 65536:
                raise ValueError('请求过大。')
            request = json.loads(line)
            request_id = request.get('id')
            method = request.get('method')
            foreground = current_foreground()
            if method == 'connect':
                message = connection.connect(request.get('chat'), allow_select=request.get('allowSelection') is True)
            elif method == 'status':
                message = connection.status()
            elif method == 'send':
                message = connection.send(request.get('text'), request.get('attachment'), confirm=request.get('confirmDraft') is True)
            else:
                raise ValueError('未知操作。')
            response = {'id': request_id, 'success': True, 'message': message, 'processId': os.getpid(),
                        'foregroundPreserved': current_foreground() == foreground}
            if method == 'connect' and connection.canvas:
                response['canvas'] = True
        except Exception as error:
            # COM controls may be rebuilt while WeChat changes pages. A failed
            # read-only probe keeps its binding for the coordinator's bounded
            # recovery checks; a dead helper is detected by its pipe instead.
            disconnected = isinstance(error, WeChatClientChanged) or (method == 'status' and not connection.chat) or (method != 'status' and not isinstance(error, ValueError))
            response = {'id': request_id, 'success': False, 'error': str(error) if isinstance(error, ValueError) else '微信控件暂时不可读（' + type(error).__name__ + '），正在复查连接。', 'uncertain': isinstance(error, SubmissionUnknown), 'disconnected': disconnected}
            if isinstance(error, MatchingDraft):
                response['matchingDraft'] = True
            if isinstance(error, ClientUnavailable):
                response.update(reason=error.reason, recovering=method in ('status', 'send'))
        if method in ('connect', 'status', 'send') and connection.mode in ('direct', 'draft', 'window'):
            response['mode'] = connection.mode
        print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if '--self-test' in sys.argv:
        import uiautomation
        print(json.dumps({'success': True, 'protocol': 2, 'uia_available': hasattr(uiautomation, 'GetRootControl'), 'desktop_actions': 0}), flush=True)
    else:
        run()
