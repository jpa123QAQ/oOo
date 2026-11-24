"""Local text sender. Uses only the exact current WeChat conversation's UIA controls."""
from __future__ import annotations
import ctypes
from ctypes import wintypes
import json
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
DRAFT_CHECK_INTERVAL = .025
SW_SHOWNOACTIVATE = 4
SW_SHOWMINNOACTIVE = 7
HWND_BOTTOM = 1
KEEP_WINDOW_GEOMETRY = 0x0001 | 0x0002  # SWP_NOSIZE | SWP_NOMOVE
BACKGROUND_ORDER_FLAGS = KEEP_WINDOW_GEOMETRY | 0x0010 | 0x0200 | 0x4000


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
        raise ClientUnavailable('window-unavailable', '请恢复微信主窗口后重试。')
    if not user32.IsWindowEnabled(hwnd):
        raise ClientUnavailable('window-unavailable', '请先关闭微信的弹窗，再重新连接。')


@contextmanager
def prepare_background_window(window, prepare):
    if not prepare:
        yield None
        return
    hwnd = window.NativeWindowHandle
    for name in ('IsIconic', 'IsWindowVisible', 'IsWindowEnabled', 'IsWindow'):
        getattr(user32, name).argtypes = [wintypes.HWND]
    if not hwnd or not user32.IsIconic(hwnd):
        yield None
        return
    foreground = current_foreground()
    if not foreground or foreground == hwnd or not genuine_wechat(window) or not user32.IsWindowVisible(hwnd) or not user32.IsWindowEnabled(hwnd):
        raise ClientUnavailable('window-unavailable', '微信主窗口暂时无法在后台恢复。')
    user32.ShowWindowAsync.argtypes = [wintypes.HWND, ctypes.c_int]
    user32.SetWindowPos.argtypes = [wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT]
    if not user32.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, BACKGROUND_ORDER_FLAGS):
        raise ClientUnavailable('window-unavailable', '暂时无法将微信窗口保持在后台。')
    if not user32.ShowWindowAsync(hwnd, SW_SHOWNOACTIVATE):
        raise ClientUnavailable('window-unavailable', '微信主窗口尚未响应后台连接。')
    try:
        deadline = time.monotonic() + .75
        while user32.IsIconic(hwnd) and time.monotonic() < deadline and current_foreground() == foreground:
            time.sleep(.025)
        if current_foreground() != foreground or user32.IsIconic(hwnd):
            raise ClientUnavailable('window-unavailable', '未能在保持当前窗口的情况下连接微信。')
        if not user32.SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, BACKGROUND_ORDER_FLAGS):
            raise ClientUnavailable('window-unavailable', '微信窗口未能保持在后台，已停止连接。')
        yield foreground
    except Exception:
        # A failed explicit attempt restores the user's original minimized state.
        if current_foreground() == foreground and user32.IsWindow(hwnd):
            user32.ShowWindowAsync(hwnd, SW_SHOWMINNOACTIVE)
        raise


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


class WeChatConnection:
    def __init__(self):
        self.chat = ''
        self.client_pid = None
        self.client_hwnd = None

    def controls(self, chat, allow_select=False, prepare_background=False):
        import uiautomation as auto
        if self.client_hwnd:
            window = auto.ControlFromHandle(self.client_hwnd)
            if window is None or not genuine_wechat(window):
                raise WeChatClientChanged('微信窗口已更换，正在重新核对会话。')
        else:
            windows = wechat_windows(auto)
            if len(windows) != 1:
                raise ClientUnavailable('window-unavailable', '请登录微信并打开唯一的微信主窗口。')
            window = windows[0]
        if self.client_pid is not None and (window.ProcessId != self.client_pid or window.NativeWindowHandle != self.client_hwnd):
            raise WeChatClientChanged('微信窗口已更换，正在重新核对会话。')
        with prepare_background_window(window, prepare_background) as foreground:
            controls = self.read_composer(auto, window, chat, allow_select, foreground)
            if foreground and current_foreground() != foreground:
                raise ClientUnavailable('window-unavailable', '当前操作窗口已切换，已停止连接。')
            return controls

    def read_composer(self, auto, window, chat, allow_select, restored_foreground):
        require_client_window(window)
        editors, buttons, headers = composer_controls(auto, window)
        if restored_foreground and (not editors or not buttons):
            # Qt can rebuild its accessibility tree after its restore event.
            deadline = time.monotonic() + .65
            while time.monotonic() < deadline and current_foreground() == restored_foreground:
                time.sleep(.05)
                fresh = auto.ControlFromHandle(window.NativeWindowHandle)
                if fresh is None:
                    break
                editors, buttons, headers = composer_controls(auto, fresh)
                if editors and buttons:
                    break
        if not editors or not buttons:
            raise ClientUnavailable('controls-unavailable', '微信暂未开放发送控件。连接会自动重试，草稿会保留。')
        if len(editors) != 1 or len(buttons) != 1:
            raise ClientUnavailable('controls-unavailable', '微信发送区域无法唯一核对，请关闭微信的其他聊天窗口后重试。')
        editor, button = editors[0], buttons[0]
        editor_name = str(editor.Name or '').strip()
        cleaned_name = clean_chat(editor_name)
        header_matches = len(headers) == 1 and str(headers[0].Name).strip() == chat
        # Some builds name the composer generically but expose the actual
        # conversation as a separate, uniquely identified heading.
        placeholder = cleaned_name in ('', '聊天输入框', '输入消息', '输入文字', 'Type a message')
        matches = header_matches if placeholder else chat in (editor_name, cleaned_name) and (not headers or header_matches)
        if not matches and allow_select:
            focus = activate_wechat_window(window)
            try:
                return self.select_chat(chat)
            finally:
                restore_foreground(focus)
        if not matches:
            raise ClientUnavailable('conversation-mismatch', '请在微信中打开与 oOo 当前所选相同的会话。')
        if value_pattern(editor) is None:
            raise ClientUnavailable('controls-unavailable', '微信输入框无法核对草稿。可复制草稿到微信发送。')
        return editor, button

    def select_chat(self, chat):
        import uiautomation as auto
        windows = wechat_windows(auto)
        if len(windows) != 1:
            raise ValueError('微信窗口已变化，已停止自动连接。')
        controls = list(descendants(windows[0], depth=30))
        active = [c for c in controls if c.ControlTypeName == 'EditControl' and is_qt_chat_editor(c)]
        for editor in active:
            if any(read_input_values(editor)):
                raise ValueError('微信当前输入框已有草稿，已保留草稿。处理后会自动连接。')
        # Only use an exact, unique visible session row. Never guess a recipient by pixels.
        rows = [c for c in controls if c.ControlTypeName == 'ListItemControl' and str(c.Name).split('\n')[0].strip() == chat and 'session_item_' in str(c.AutomationId) and not c.IsOffscreen]
        if len(rows) == 1:
            if select_session_row(rows[0]):
                for _ in range(6):
                    time.sleep(.15)
                    try:
                        return self.controls(chat)
                    except ClientUnavailable:
                        pass
        # A collapsed/virtualized session may be absent. Search only in an
        # empty, unambiguous local search field; never overwrite a user query.
        search = [c for c in controls if c.ControlTypeName == 'EditControl' and c.Name == '搜索']
        if len(search) == 1:
            field = value_pattern(search[0])
            if field is not None and not field.Value:
                search[0].SetFocus()
                field.SetValue(chat)
                for _ in range(8):
                    time.sleep(.15)
                    if field.Value != chat:
                        raise ValueError('微信搜索状态已变化，已停止自动连接。')
                    fresh = list(descendants(auto.ControlFromHandle(windows[0].NativeWindowHandle), depth=30))
                    found = [c for c in fresh if 'search_item_' in str(c.AutomationId) and (str(c.Name).split('\n')[0].strip() == chat or any(str(child.Name) == chat for child in descendants(c,depth=3,limit=30)))]
                    if len(found) == 1 and select_session_row(found[0]):
                        time.sleep(.2)
                        return self.controls(chat)
                    if len(found) > 1:
                        break
                if field.Value == chat:
                    field.SetValue('')
        raise ValueError('请在微信中打开当前同名会话后重新连接。若仍无法连接，此版本未暴露可用的发送控件。')

    def connect(self, chat, allow_select=False, prepare_background=False):
        if not isinstance(chat, str) or not chat.strip() or len(chat) > 256:
            raise ValueError('会话名称无效。')
        self.chat = ''
        self.client_pid = None
        self.client_hwnd = None
        editor, _ = self.controls(chat, allow_select=allow_select, prepare_background=prepare_background)
        window = editor.GetTopLevelControl()
        self.client_pid = window.ProcessId
        self.client_hwnd = window.NativeWindowHandle
        self.chat = chat
        return '已连接当前微信会话'

    def send(self, text, foreground=None):
        if not self.chat:
            raise ValueError('请先连接当前会话。')
        if not isinstance(text, str) or not text.strip() or len(text.encode('utf-8')) > 10000 or '\x00' in text:
            raise ValueError('消息不能为空，最多 10000 个 UTF-8 字节。')
        assert_foreground(foreground)
        wait_for_send_keys(foreground)
        editor, _ = self.controls(self.chat)
        if any(read_input_values(editor)):
            raise ValueError('微信输入框已有草稿，请处理草稿后再发送。')
        # Input and submission target the bound conversation's verified window.
        # It must not activate WeChat, move the pointer or change keyboard focus.
        with background_submission_scope(editor, foreground):
            # Recheck before writing: the user may have edited or switched chats.
            editor, _ = self.controls(self.chat)
            if any(read_input_values(editor)):
                raise ValueError('微信输入框已有草稿，已保留草稿，未发送。')
            assert_foreground(foreground)
            if write_background_input(editor, text) is False:
                raise ValueError('微信未接受文字输入，未发送；请检查微信草稿。')
            # Qt can update its Value and Legacy accessibility channels on
            # different event-loop turns. Read fresh controls, never a cached
            # pre-write pattern, and require two consecutive verified reads.
            deadline, matches = time.monotonic() + 2.0, 0
            expected = normalize_input(text)
            while True:
                check_editor, button = self.controls(self.chat)
                values = [normalize_input(value) for value in read_input_values(check_editor)]
                verified = expected in values and all(value in ('', expected) for value in values)
                matches = matches + 1 if verified and getattr(button, 'IsEnabled', True) is not False else 0
                if matches >= 2:
                    break
                if time.monotonic() >= deadline:
                    raise ValueError('微信输入未通过核验，已保留草稿且未点击发送；请在微信中检查草稿。')
                time.sleep(DRAFT_CHECK_INTERVAL)
            try:
                # Keep the Qt context through receipt checking: restoring it
                # before posted Return events run would cancel the shortcut.
                background_submit(button, check_editor, text=text, foreground=foreground)
                # A queued key is not a receipt. Require fresh, stable empty
                # input and never retry a submitted request.
                deadline, cleared = time.monotonic() + 5.0, 0
                while True:
                    current_editor, _ = self.controls(self.chat)
                    cleared = cleared + 1 if not any(read_input_values(current_editor)) else 0
                    if cleared >= 2:
                        break
                    if time.monotonic() >= deadline:
                        raise SubmissionUnknown('微信输入框未确认提交。')
                    time.sleep(DRAFT_CHECK_INTERVAL)
            except SubmissionNotAttempted:
                # Preparation/queue rejection happened before a send action.
                # Keep both drafts and report this accurately, without retries.
                raise
            except Exception as error:
                self.chat = ''
                raise SubmissionUnknown('发送结果未知，请到微信核对，勿重复发送。') from error
            self.focus_preserved = foreground is not None and current_foreground() == int(foreground)
            return '已在后台提交给微信客户端' if self.focus_preserved else '已提交给微信客户端'


def clean_chat(value):
    return re.sub(r'(?:(?:长按|按住)鼠标\s*)?语音输入(?:文字)?$', '', str(value or '')).strip()


def is_send_label(value):
    normalized = str(value or '').strip().replace('（', '(').replace('）', ')')
    return bool(re.fullmatch(r'(?:发送|發送|傳送|send)(?:\s*\(&?s\))?', normalized, flags=re.I))


def uia_client(auto):
    return auto.uiautomation._AutomationClient.instance().IUIAutomation


def composer_in_controls(controls):
    editors, buttons, headers = [], [], []
    for control in controls:
        role = control.ControlTypeName
        if role == 'EditControl' and is_qt_chat_editor(control) and not control.IsOffscreen:
            editors.append(control)
        if role == 'ButtonControl' and is_send_label(control.Name) and not control.IsOffscreen:
            buttons.append(control)
        if str(control.AutomationId).split('.')[-1] == 'current_chat_name_label' and not control.IsOffscreen:
            headers.append(control)
    return editors, buttons, headers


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
    try:
        client = uia_client(auto)
        ids = auto.PropertyId
        types = auto.ControlType
        edit = client.CreatePropertyCondition(ids.ControlTypeProperty, types.EditControl)
        button = client.CreatePropertyCondition(ids.ControlTypeProperty, types.ButtonControl)
        caption = client.CreatePropertyCondition(ids.ControlTypeProperty, types.TextControl)
        label = client.CreatePropertyCondition(ids.ClassNameProperty, 'mmui::XTextView')
        condition = client.CreateOrCondition(client.CreateOrCondition(edit, button), client.CreateOrCondition(caption, label))
        cache = client.CreateCacheRequest()
        for property_id in (ids.ControlTypeProperty, ids.NameProperty, ids.IsOffscreenProperty,
                            ids.ClassNameProperty, ids.AutomationIdProperty):
            cache.AddProperty(property_id)
        hits = window.Element.FindAllBuildCache(UIA_DESCENDANTS, condition, cache)
        editors, buttons, headers = [], [], []
        for index in range(hits.Length):
            hit = hits.GetElement(index)
            if hit.CachedIsOffscreen:
                continue
            identifier = str(hit.CachedAutomationId or '').split('.')[-1]
            if identifier == 'current_chat_name_label':
                headers.append(auto.Control.CreateControlFromElement(hit))
            if hit.CachedControlType == types.EditControl and (
                identifier == 'chat_input_field' or str(hit.CachedClassName).startswith('mmui::ChatInput')
            ):
                editors.append(auto.Control.CreateControlFromElement(hit))
            elif hit.CachedControlType == types.ButtonControl and is_send_label(hit.CachedName):
                buttons.append(auto.Control.CreateControlFromElement(hit))
        if editors and buttons and headers:
            return editors, buttons, headers
    except Exception:
        # Older providers may not expose the same roles to cached UIA queries.
        pass

    controls = list(descendants(window, depth=30, skip_sessions=True))
    if len(controls) <= 2:
        fresh = auto.ControlFromHandle(window.NativeWindowHandle)
        if fresh is not None:
            controls = list(descendants(fresh, depth=30, skip_sessions=True))
    main = composer_in_controls(controls)
    if main[0] and main[1]:
        return main
    # A separate native Qt surface can have its own automation root.
    # Keep its heading, editor and send button together.
    matches = []
    for child in native_child_roots(auto, window):
        result = composer_in_controls(descendants(child, depth=22, limit=500, skip_sessions=True))
        if len(result[0]) == len(result[1]) == len(result[2]) == 1:
            matches.append(result)
    if len(matches) == 1:
        return matches[0]
    return main


def wechat_windows(auto):
    root = auto.GetRootControl()
    windows = None
    try:
        client = uia_client(auto)
        ids = auto.PropertyId
        condition = client.CreatePropertyCondition(ids.ClassNameProperty, 'mmui::MainWindow')
        for name in ('微信', 'Weixin', 'WeChat'):
            name_is = client.CreatePropertyCondition(ids.NameProperty, name)
            condition = client.CreateOrCondition(condition, name_is)
        hits = root.Element.FindAll(UIA_CHILDREN, condition)
        if hits and hits.Length:
            windows = [auto.Control.CreateControlFromElement(hits.GetElement(index)) for index in range(hits.Length)]
    except Exception:
        pass
    candidates = []
    for control in windows if windows is not None else root.GetChildren():
        try:
            if (control.Name in ('微信', 'Weixin', 'WeChat') or str(control.ClassName).startswith('mmui::MainWindow')) and genuine_wechat(control):
                candidates.append(control)
        except Exception:
            continue
    main = [control for control in candidates if control.ClassName == 'mmui::MainWindow']
    if len(main) == 1:
        return main
    if len(candidates) > 1:
        # History/search windows share WeChat's process and Qt window class.
        # Only the real chat shell contains the MainView navigation root.
        candidates = [window for window in candidates if any(str(c.AutomationId) == 'MainView' for c in descendants(window, depth=4, limit=80))]
    return candidates


def normalize_input(value):
    # Normalize only representations of line breaks, never trim user text.
    return value.replace('\r\n', '\n').replace('\r', '\n').replace('\u2029', '\n').replace('\u2028', '\n')


def current_foreground():
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    return user32.GetForegroundWindow()


def assert_foreground(expected):
    if expected is not None and current_foreground() != int(expected):
        raise ValueError('当前操作窗口已切换，已停止提交，请检查微信草稿。')


def read_input_values(editor):
    values = []
    for getter in ('GetValuePattern', 'GetLegacyIAccessiblePattern'):
        try:
            pattern = getattr(editor, getter)()
            if pattern is not None:
                value = pattern.Value
                if value is None or isinstance(value, str):
                    values.append(value or '')
        except Exception:
            continue
    if not values:
        raise ValueError('当前微信输入框无法读取草稿，已停止发送。')
    return values


def activate_editor(editor):
    focus = activate_wechat_window(editor.GetTopLevelControl())
    try:
        editor.SetFocus()
        if not editor.HasKeyboardFocus:
            raise ValueError('无法聚焦微信输入框，请打开微信主窗口后重试。')
        return focus
    except Exception:
        restore_foreground(focus)
        raise


def activate_wechat_window(window):
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    previous = user32.GetForegroundWindow()
    if not genuine_wechat(window):
        raise ValueError('输入框所属窗口未通过微信身份校验，未发送。')
    # Qt/COM may report a failed/no-result action even when it succeeded.
    # Verify actual window/focus state rather than trusting action return values.
    window.SetActive(waitTime=.1)
    target = window.NativeWindowHandle
    if user32.GetForegroundWindow() != target:
        raise ValueError('微信窗口尚未激活，未写入文字或发送。')
    return previous, target


def restore_foreground(focus):
    if not focus:
        return
    previous, target = focus
    user32.IsWindow.argtypes = [ctypes.c_void_p]
    user32.SetForegroundWindow.argtypes = [ctypes.c_void_p]
    # Do not steal focus if the user moved to another app while submitting.
    if previous and previous != target and user32.GetForegroundWindow() == target and user32.IsWindow(previous):
        user32.SetForegroundWindow(previous)


def value_pattern(editor):
    pattern = editor.GetValuePattern()
    return pattern if pattern is not None else editor.GetLegacyIAccessiblePattern()


def button_action(button):
    pattern = button.GetInvokePattern()
    if pattern is not None:
        return pattern.Invoke
    legacy = button.GetLegacyIAccessiblePattern()
    return legacy.DoDefaultAction if legacy is not None else None


def is_qt_chat_editor(editor):
    return editor is not None and (
        str(editor.ClassName).startswith('mmui::ChatInput')
        or 'chat_input_field' in str(editor.AutomationId).split('.'))


@contextmanager
def background_submission_scope(editor, foreground=None):
    """Temporarily supply Qt's input/shortcut context, without OS activation.

    WM_SETFOCUS is a *notification* here, not SetFocus/SetForegroundWindow.
    Qt's Windows plugin uses it to restore its internal focus object and
    shortcut context. Windows keyboard focus, Z-order and cursor stay intact.
    The Electron caller separately holds its foreground lock throughout send.
    """
    if not is_qt_chat_editor(editor):
        yield
        return
    window = editor.GetTopLevelControl()
    expected_foreground = current_foreground() if foreground is None else int(foreground)
    assert_foreground(expected_foreground)
    if not genuine_wechat(window):
        raise SubmissionNotAttempted('微信窗口身份已变化，未提交。')
    # Reuse the strict HWND/thread/PID checks before notifying any window.
    try:
        background_input_target(editor)
    except Exception as error:
        raise SubmissionNotAttempted(str(error)) from error
    hwnd = window.NativeWindowHandle
    # Do not alter an already genuine focus context.
    if expected_foreground == hwnd or editor.HasKeyboardFocus:
        yield
        return
    user32.SendMessageTimeoutW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t, wintypes.UINT, wintypes.UINT, ctypes.POINTER(ctypes.c_size_t)]
    user32.SendMessageTimeoutW.restype = ctypes.c_ssize_t
    user32.IsWindowEnabled.argtypes = [wintypes.HWND]
    user32.IsIconic.argtypes = [wintypes.HWND]
    if not user32.IsWindowEnabled(hwnd) or user32.IsIconic(hwnd):
        raise SubmissionNotAttempted('微信主窗口不可用，未提交；请关闭微信中的对话框或恢复窗口。')
    def notify(message, other):
        result = ctypes.c_size_t()
        # Bounded IPC; a frozen client cannot freeze this helper indefinitely.
        return bool(user32.SendMessageTimeoutW(hwnd, message, other or 0, 0, 0x02 | 0x20, 350, ctypes.byref(result)))
    try:
        if not notify(0x0007, expected_foreground):  # WM_SETFOCUS
            raise SubmissionNotAttempted('微信未响应提交准备，文字已保留为草稿，未发送。')
        deadline = time.monotonic() + .5
        while not editor.HasKeyboardFocus:
            assert_foreground(expected_foreground)
            if time.monotonic() >= deadline:
                raise SubmissionNotAttempted('微信未恢复发送快捷键上下文，文字已保留为草稿，未发送。')
            time.sleep(.025)
        assert_foreground(expected_foreground)
        yield
    finally:
        # If the user actually switched to WeChat, retain its real focus. If
        # notification timed out, also queue cleanup so a late focus-in cannot
        # leave a stale internal active state after the window responds.
        actual = current_foreground()
        if actual != hwnd:
            try:
                restored = notify(0x0008, actual)  # WM_KILLFOCUS
            except Exception:
                restored = False
            if not restored:
                user32.PostMessageW.argtypes = [wintypes.HWND, wintypes.UINT, ctypes.c_size_t, ctypes.c_ssize_t]
                user32.PostMessageW(hwnd, 0x0008, actual or 0, 0)


def background_submit(button, editor=None, *, text=None, foreground=None):
    window = button.GetTopLevelControl()
    if not genuine_wechat(window) or not button.IsEnabled:
        raise SubmissionNotAttempted('微信发送控件不可用，文字已保留，未提交。')
    qt_editor = is_qt_chat_editor(editor)
    if qt_editor:
        # WeChat 4.x may expose a legacy press action which returns normally but
        # does nothing in the background. Use one directed Return key pair on
        # the verified input window, instead of that semantic action.
        try:
            if editor.GetTopLevelControl().NativeWindowHandle != window.NativeWindowHandle:
                raise ValueError('输入框与发送按钮不属于同一个微信窗口。')
            wait_for_send_keys(foreground)
            target = background_input_target(editor)
            if text is not None:
                expected = normalize_input(text)
                values = [normalize_input(value) for value in read_input_values(editor)]
                if expected not in values or any(value not in ('', expected) for value in values):
                    raise ValueError('回车前草稿已变化，已保留内容，未提交。')
            assert_foreground(foreground)
            user32.MapVirtualKeyW.argtypes = [wintypes.UINT, wintypes.UINT]
            scan = int(user32.MapVirtualKeyW(0x0D, 0))
            if not 0 < scan <= 0xFF:
                raise ValueError('无法核对回车扫描码。')
        except Exception as error:
            raise SubmissionNotAttempted(str(error)) from error
        down = 1 | (scan << 16)
        # The receiving message loop translates Return itself. Posting an
        # additional WM_CHAR(13) could submit twice, so never add one here.
        if not user32.PostMessageW(target, 0x0100, 0x0D, down):
            raise SubmissionNotAttempted('后台回车请求未送达微信，文字已保留为草稿。')
        if not user32.PostMessageW(target, 0x0101, 0x0D, down | (1 << 30) | (1 << 31)):
            raise SubmissionUnknown('回车已触发但释放结果未确认，请到微信核对，勿重复发送。')
        return 'enter'
    legacy = button.GetLegacyIAccessiblePattern()
    if legacy is None:
        raise SubmissionNotAttempted('微信没有提供后台发送操作，未提交。')
    legacy.DoDefaultAction(waitTime=.05)
    return 'press'


class GuiThreadInfo(ctypes.Structure):
    _fields_ = [('cbSize',wintypes.DWORD),('flags',wintypes.DWORD),('hwndActive',wintypes.HWND),('hwndFocus',wintypes.HWND),('hwndCapture',wintypes.HWND),('hwndMenuOwner',wintypes.HWND),('hwndMoveSize',wintypes.HWND),('hwndCaret',wintypes.HWND),('rcCaret',wintypes.RECT)]


def wait_for_send_keys(foreground=None):
    """Do not let held Ctrl/Shift/Alt/Win or Return change the send shortcut."""
    user32.GetAsyncKeyState.argtypes = [ctypes.c_int]
    user32.GetAsyncKeyState.restype = ctypes.c_short
    deadline = time.monotonic() + 0.8
    while any(user32.GetAsyncKeyState(key) & 0x8000 for key in (0x0D, 0x10, 0x11, 0x12, 0x5B, 0x5C)):
        assert_foreground(foreground)
        if time.monotonic() >= deadline:
            raise SubmissionNotAttempted('请松开回车或组合键后重试；本次未提交。')
        time.sleep(.025)
    assert_foreground(foreground)


def background_input_target(editor):
    window = editor.GetTopLevelControl()
    if not genuine_wechat(window):
        raise ValueError('微信当前输入位置未就绪，未填写或发送。')
    user32.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD)]
    user32.GetGUIThreadInfo.argtypes = [wintypes.DWORD, ctypes.POINTER(GuiThreadInfo)]
    user32.GetAncestor.argtypes = [ctypes.c_void_p, wintypes.UINT]
    user32.GetAncestor.restype = ctypes.c_void_p
    user32.PostMessageW.argtypes = [ctypes.c_void_p,wintypes.UINT,ctypes.c_size_t,ctypes.c_ssize_t]
    pid = wintypes.DWORD()
    thread = user32.GetWindowThreadProcessId(window.NativeWindowHandle,ctypes.byref(pid))
    if not thread or pid.value != window.ProcessId:
        raise ValueError('微信输入窗口的进程已变化，未执行操作。')
    info = GuiThreadInfo();info.cbSize = ctypes.sizeof(info)
    if not user32.GetGUIThreadInfo(thread,ctypes.byref(info)):
        raise ValueError('无法核对微信后台输入位置，未填写或发送。')
    # Windows clears hwndFocus when a Qt window loses activation; Qt retains
    # its internal focused widget and routes character events in its main HWND.
    target = info.hwndFocus or window.NativeWindowHandle
    if user32.GetAncestor(target,2) != window.NativeWindowHandle:
        raise ValueError('微信当前输入位置属于其他窗口，未填写或发送。')
    target_pid = wintypes.DWORD()
    if user32.GetWindowThreadProcessId(target, ctypes.byref(target_pid)) != thread or target_pid.value != pid.value:
        raise ValueError('微信输入位置的线程已变化，未执行操作。')
    return target


def write_background_input(editor, text):
    target = background_input_target(editor)
    # UIA SetValue activates this Qt client. Address only its existing focused
    # editor with UTF-16 character messages; never send Enter/key-down events.
    # Bare LF is ignored by Qt's key-text path. A Unicode line separator is
    # inserted as text, then normalizes back to LF on readback; unlike Return
    # key events, it cannot trigger the send shortcut while composing.
    data = normalize_input(text).replace('\n', '\u2028').encode('utf-16le')
    for offset in range(0,len(data),2):
        unit = int.from_bytes(data[offset:offset+2],'little')
        if not user32.PostMessageW(target,0x0102,unit,1):
            raise ValueError('微信后台输入未完成，请检查草稿，未点击发送。')
        if offset and offset % 256 == 0:
            time.sleep(.01)


def select_session_row(row):
    return verified_click(row) is not False


def verified_click(control):
    """One click on a fresh, visible control belonging to the genuine client."""
    window = control.GetTopLevelControl()
    if not genuine_wechat(window) or control.IsOffscreen or not control.IsEnabled:
        raise ValueError('微信控件不可点击，未执行操作。')
    rect, outer = control.BoundingRectangle, window.BoundingRectangle
    if rect.width() <= 0 or rect.height() <= 0 or not outer.contains(rect.xcenter(), rect.ycenter()):
        raise ValueError('微信控件位置无效，未执行操作。')
    user32.GetForegroundWindow.restype = ctypes.c_void_p
    user32.GetWindowThreadProcessId.argtypes = [ctypes.c_void_p, ctypes.POINTER(wintypes.DWORD)]
    foreground_pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(user32.GetForegroundWindow(), ctypes.byref(foreground_pid))
    user32.WindowFromPoint.argtypes = [wintypes.POINT]
    user32.WindowFromPoint.restype = ctypes.c_void_p
    user32.GetAncestor.argtypes = [ctypes.c_void_p, wintypes.UINT]
    user32.GetAncestor.restype = ctypes.c_void_p
    hit = user32.WindowFromPoint(wintypes.POINT(rect.xcenter(), rect.ycenter()))
    if foreground_pid.value != window.ProcessId or user32.GetAncestor(hit, 2) != window.NativeWindowHandle:
        raise ValueError('微信控件被遮挡或窗口已切换，未执行操作。')
    control.Click(simulateMove=False, waitTime=.05)


def run():
    # Never log message text. Only protocol results are written to stdout.
    connection = WeChatConnection()
    print(json.dumps({'ready': True, 'processId': os.getpid()}), flush=True)
    for line in sys.stdin.buffer:
        request_id = None
        method = None
        try:
            if len(line) > 65536:
                raise ValueError('请求过大。')
            request = json.loads(line)
            request_id = request.get('id')
            method = request.get('method')
            if request.get('method') == 'connect':
                allow_select = request.get('allowSelection') is True
                foreground = current_foreground() if not allow_select else None
                message = connection.connect(
                    request.get('chat'), allow_select=allow_select,
                    prepare_background=not allow_select and request.get('prepareBackground') is True,
                )
            elif request.get('method') == 'status':
                if not connection.chat:
                    raise ValueError('微信连接已断开。')
                connection.controls(connection.chat)
                message = '微信连接可用'
            elif request.get('method') == 'send':
                foreground = request.get('foregroundWindow')
                if not isinstance(foreground, str) or not re.fullmatch(r'[1-9][0-9]{0,19}', foreground):
                    raise ValueError('后台发送焦点核对信息缺失，请重新连接。')
                message = connection.send(request.get('text'), foreground)
            else:
                raise ValueError('未知操作。')
            response = {'id': request_id, 'success': True, 'message': message, 'processId': os.getpid()}
            if request.get('method') == 'send':
                response['foregroundPreserved'] = connection.focus_preserved
            elif request.get('method') == 'connect':
                response['foregroundPreserved'] = bool(foreground and current_foreground() == foreground)
        except Exception as error:
            # COM controls may be rebuilt while WeChat changes pages. A failed
            # read-only probe keeps its binding for the coordinator's bounded
            # recovery checks; a dead helper is detected by its pipe instead.
            disconnected = isinstance(error, WeChatClientChanged) or (method == 'status' and not connection.chat) or (method != 'status' and not isinstance(error, ValueError))
            response = {'id': request_id, 'success': False, 'error': str(error) if isinstance(error, ValueError) else '微信控件暂时不可读（' + type(error).__name__ + '），正在复查连接。', 'uncertain': isinstance(error, SubmissionUnknown), 'disconnected': disconnected}
            if isinstance(error, ClientUnavailable):
                response.update(reason=error.reason, recovering=method in ('status', 'send'))
        print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    sys.stdout.reconfigure(encoding='utf-8')
    if '--self-test' in sys.argv:
        import uiautomation
        print(json.dumps({'success': True, 'protocol': 1, 'uia_available': hasattr(uiautomation, 'GetRootControl'), 'desktop_actions': 0}), flush=True)
    else:
        run()
