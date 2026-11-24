import unittest
from unittest.mock import Mock, patch
import sys
from windows_sender import WeChatConnection, SubmissionUnknown, clean_chat


class SenderTests(unittest.TestCase):
    def test_transient_native_status_errors_do_not_discard_the_connection(self):
        import io
        import json
        from windows_sender import run
        connection = Mock(chat='合成测试会话')
        connection.controls.side_effect = RuntimeError('transient control rebuild')
        output = io.StringIO()
        with patch('windows_sender.WeChatConnection', return_value=connection), patch('windows_sender.sys.stdin', Mock(buffer=io.BytesIO(b'{"id":"status-test","method":"status"}\n'))), patch('windows_sender.sys.stdout', output):
            run()
        response = json.loads(output.getvalue().splitlines()[-1])
        self.assertFalse(response['success'])
        self.assertFalse(response['disconnected'])
        self.assertFalse(response['uncertain'])
        self.assertEqual(connection.chat, '合成测试会话')

    def test_readonly_connect_preserves_the_no_selection_policy(self):
        connection = WeChatConnection()
        connection.controls = Mock(return_value=(Mock(), Mock()))
        connection.connect('合成测试会话', allow_select=False)
        connection.controls.assert_called_once_with('合成测试会话', allow_select=False, prepare_background=False)
        self.assertEqual(connection.chat, '合成测试会话')

    def setUp(self):
        self.focus = patch('windows_sender.activate_editor', return_value=None)
        self.focus_mock = self.focus.start()
        self.restore = patch('windows_sender.restore_foreground').start()
        self.click_patch = patch('windows_sender.verified_click')
        self.click = self.click_patch.start()
        self.submit_patch = patch('windows_sender.background_submit')
        self.submit = self.submit_patch.start()
        self.keys_patch = patch('windows_sender.wait_for_send_keys')
        self.keys = self.keys_patch.start()
        self.write_patch=patch('windows_sender.write_background_input')
        self.write = self.write_patch.start()
        self.addCleanup(patch.stopall)

    def setup_sender(self, draft='', fail=False):
        connection = WeChatConnection()
        connection.chat = '合成测试会话'
        value = Mock(Value=draft)
        value.SetValue.side_effect = lambda text: setattr(value, 'Value', text)
        editor = Mock(Name=connection.chat)
        editor.GetValuePattern.return_value = value
        self.write.side_effect=lambda _editor,text:value.SetValue(text)
        button = Mock()
        invoke = button.GetInvokePattern.return_value
        def consumed():
            value.Value = ''
            editor.GetLegacyIAccessiblePattern.return_value.Value = ''
        invoke.Invoke.side_effect = consumed
        self.submit.side_effect = lambda *_args, **_kwargs: invoke.Invoke()
        if fail:
            invoke.Invoke.side_effect = RuntimeError('unknown')
        connection.controls = Mock(return_value=(editor, button))
        return connection, value, invoke

    def test_existing_draft_is_preserved(self):
        connection, value, invoke = self.setup_sender('existing')
        with self.assertRaises(ValueError):
            connection.send('synthetic')
        self.assertEqual(value.Value, 'existing')
        invoke.Invoke.assert_not_called()

    def test_input_is_checked_before_single_submission(self):
        connection, value, invoke = self.setup_sender()
        self.assertIn('客户端', connection.send('synthetic'))
        self.assertEqual(value.Value, '')
        invoke.Invoke.assert_called_once()
        self.assertGreaterEqual(connection.controls.call_count, 4)

    def test_delayed_qt_value_update_is_waited_for_without_rewriting_or_resending(self):
        connection, value, invoke = self.setup_sender()
        reads = iter([[''], [''], [''], ['synthetic'], ['synthetic'], [''], ['']])
        with patch('windows_sender.read_input_values', side_effect=lambda _editor: next(reads)), patch('windows_sender.time.sleep'):
            connection.send('synthetic')
        value.SetValue.assert_called_once_with('synthetic')
        invoke.Invoke.assert_called_once()

    def test_legacy_value_can_verify_when_qt_value_channel_is_empty(self):
        connection, value, invoke = self.setup_sender()
        value.SetValue.side_effect = lambda text: setattr(connection.controls.return_value[0].GetLegacyIAccessiblePattern.return_value, 'Value', text)
        connection.controls.return_value[0].GetLegacyIAccessiblePattern.return_value.Value = ''
        connection.send('synthetic')
        invoke.Invoke.assert_called_once()

    def test_legacy_draft_is_preserved_even_if_value_channel_reports_empty(self):
        connection, value, invoke = self.setup_sender()
        connection.controls.return_value[0].GetLegacyIAccessiblePattern.return_value.Value = 'existing draft'
        with self.assertRaises(ValueError):
            connection.send('synthetic')
        value.SetValue.assert_not_called()
        invoke.Invoke.assert_not_called()

    def test_failed_readback_preserves_input_and_never_clicks_send(self):
        connection, value, invoke = self.setup_sender()
        with patch('windows_sender.read_input_values', side_effect=[[''], [''], ['wrong']]), patch('windows_sender.time.monotonic', side_effect=[0, 3]):
            with self.assertRaisesRegex(ValueError, '未通过核验'):
                connection.send('synthetic')
        self.assertEqual(value.Value, 'synthetic')
        invoke.Invoke.assert_not_called()

    def test_text_changed_during_focus_is_preserved(self):
        connection, value, invoke = self.setup_sender()
        with patch('windows_sender.read_input_values', side_effect=[[''], ['user draft']]):
            with self.assertRaisesRegex(ValueError, '已有草稿'):
                connection.send('synthetic')
        value.SetValue.assert_not_called()
        invoke.Invoke.assert_not_called()

    def test_line_endings_normalize_without_trimming_spaces_or_changing_content(self):
        from windows_sender import normalize_input
        self.assertEqual(normalize_input(' 中文\r\n🙂\u2029尾 '), ' 中文\n🙂\n尾 ')
        self.assertNotEqual(normalize_input(' text '), 'text')

    def test_focus_checks_actual_state_when_com_reports_false(self):
        self.focus.stop()
        from windows_sender import activate_editor
        editor = Mock(HasKeyboardFocus=True)
        window = editor.GetTopLevelControl.return_value
        window.NativeWindowHandle = 321
        window.SetActive.return_value = False
        editor.SetFocus.return_value = False
        user32 = Mock()
        user32.GetForegroundWindow.side_effect = [123, 321]
        with patch('windows_sender.user32', user32), patch('windows_sender.genuine_wechat', return_value=True):
            self.assertEqual(activate_editor(editor), (123, 321))
        editor.SetFocus.assert_called_once_with()

    def test_focus_refuses_when_foreground_did_not_change(self):
        self.focus.stop()
        from windows_sender import activate_editor
        editor = Mock()
        editor.GetTopLevelControl.return_value.NativeWindowHandle = 321
        user32 = Mock()
        user32.GetForegroundWindow.return_value = 123
        with patch('windows_sender.user32', user32), patch('windows_sender.genuine_wechat', return_value=True):
            with self.assertRaisesRegex(ValueError, '未激活'):
                activate_editor(editor)
        editor.SetFocus.assert_not_called()

    def test_focus_refuses_when_editor_has_no_keyboard_focus(self):
        self.focus.stop()
        from windows_sender import activate_editor
        editor = Mock(HasKeyboardFocus=False)
        editor.GetTopLevelControl.return_value.NativeWindowHandle = 321
        user32 = Mock()
        user32.GetForegroundWindow.return_value = 321
        with patch('windows_sender.user32', user32), patch('windows_sender.genuine_wechat', return_value=True):
            with self.assertRaisesRegex(ValueError, '无法聚焦'):
                activate_editor(editor)

    def test_control_changes_do_not_send(self):
        connection, value, invoke = self.setup_sender()
        connection.controls.side_effect = [(Mock(GetValuePattern=lambda: value), Mock()), ValueError('changed')]
        with self.assertRaises(ValueError):
            connection.send('synthetic')
        invoke.Invoke.assert_not_called()

    def test_unknown_result_is_not_retried(self):
        connection, value, invoke = self.setup_sender(fail=True)
        with self.assertRaises(SubmissionUnknown):
            connection.send('synthetic')
        self.assertEqual(connection.chat, '')
        invoke.Invoke.assert_called_once()

    def test_invalid_text_never_touches_controls(self):
        connection, value, invoke = self.setup_sender()
        for text in ['', ' ', '\0', '文' * 4000, None]:
            with self.assertRaises(ValueError):
                connection.send(text)
        connection.controls.assert_not_called()

    def test_rejected_invoke_does_not_report_a_successful_submission(self):
        connection, value, invoke = self.setup_sender()
        invoke.Invoke.side_effect = None
        invoke.Invoke.return_value = False
        with self.assertRaises(SubmissionUnknown):
            connection.send('synthetic')
        self.assertEqual(connection.chat, '')
        invoke.Invoke.assert_called_once()

    def test_canvas_only_clients_return_a_clear_compatibility_reason(self):
        from windows_sender import ClientUnavailable
        window = Mock(Name='微信')
        window.GetChildren.return_value = [Mock(GetChildren=lambda: [])]
        auto = Mock()
        auto.GetRootControl.return_value.GetChildren.return_value = [window]
        auto.ControlFromHandle.return_value = window
        with patch.dict(sys.modules, {'uiautomation': auto}), patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.require_client_window'):
            with patch('windows_sender.activate_wechat_window') as bring_to_front:
                with self.assertRaises(ClientUnavailable) as rejected:
                    WeChatConnection().connect('合成测试会话', allow_select=True)
                self.assertEqual(rejected.exception.reason, 'controls-unavailable')
                bring_to_front.assert_not_called()

    def test_editor_and_visible_chat_heading_must_match_same_conversation(self):
        from windows_sender import ClientUnavailable
        title = Mock(Name='另一个合成会话', AutomationId='view.current_chat_name_label', IsOffscreen=False)
        editor = Mock(Name='合成测试会话', ClassName='mmui::ChatInputField',
                      AutomationId='chat_input_field', IsOffscreen=False, ControlTypeName='EditControl')
        button = Mock(Name='发送（S）', IsOffscreen=False, ControlTypeName='ButtonControl')
        window = Mock(Name='微信', NativeWindowHandle=123, ProcessId=42)
        window.GetChildren.return_value = [title, editor, button]
        for element in (editor, button, title):
            element.GetChildren.return_value = []
            element.GetTopLevelControl.return_value = window
        auto = Mock()
        auto.GetRootControl.return_value.GetChildren.return_value = [window]
        with patch.dict(sys.modules, {'uiautomation': auto}), patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.require_client_window'):
            with patch('windows_sender.activate_wechat_window') as bring_to_front:
                with self.assertRaises(ClientUnavailable) as rejected:
                    WeChatConnection().connect('合成测试会话')
                self.assertEqual(rejected.exception.reason, 'conversation-mismatch')
                bring_to_front.assert_not_called()
            title.Name = '合成测试会话'
            connection = WeChatConnection()
            connection.connect('合成测试会话')
            self.assertEqual((connection.client_pid, connection.client_hwnd), (42, 123))
            from windows_sender import WeChatClientChanged
            window.NativeWindowHandle = 234
            with self.assertRaises(WeChatClientChanged):
                connection.controls('合成测试会话')

    def test_missing_controls_before_input_are_recoverable_and_do_not_write(self):
        import io
        import json
        from windows_sender import ClientUnavailable, run
        connection = WeChatConnection()
        connection.chat = '合成测试会话'
        connection.controls = Mock(side_effect=ClientUnavailable('controls-unavailable', '微信未提供发送控件'))
        request = b'{"id":1,"method":"send","text":"synthetic-only","foregroundWindow":"123"}\n'
        output = io.StringIO()
        with patch('windows_sender.WeChatConnection', return_value=connection), patch('windows_sender.assert_foreground'), patch('windows_sender.sys.stdin', Mock(buffer=io.BytesIO(request))), patch('windows_sender.sys.stdout', output):
            run()
        reply = json.loads(output.getvalue().splitlines()[-1])
        self.assertFalse(reply['success'])
        self.assertTrue(reply['recovering'])
        self.assertFalse(reply['uncertain'])
        self.assertEqual(reply['reason'], 'controls-unavailable')
        self.write.assert_not_called()
        self.submit.assert_not_called()

    def test_session_selection_clicks_the_exact_verified_row_once(self):
        from windows_sender import select_session_row
        row=Mock();self.click.side_effect=None
        self.assertTrue(select_session_row(row))
        self.click.assert_called_once_with(row)

    def test_failed_session_selection_is_not_reported_as_connected(self):
        from windows_sender import select_session_row
        row=Mock();self.click.side_effect=None;self.click.return_value=False
        self.assertFalse(select_session_row(row))
        row.GetLegacyIAccessiblePattern.assert_not_called()

    def test_noop_submission_is_uncertain_and_never_clicked_twice(self):
        connection, value, invoke = self.setup_sender()
        invoke.Invoke.side_effect = None
        with patch('windows_sender.time.monotonic', side_effect=[0, 0, 0, 6]):
            with self.assertRaises(SubmissionUnknown):
                connection.send('synthetic')
        self.submit.assert_called_once()
        self.assertEqual(value.Value, 'synthetic')
        self.assertEqual(connection.chat, '')

    def test_background_sending_never_activates_or_clicks_a_window(self):
        connection, value, invoke = self.setup_sender()
        connection.send('synthetic')
        self.focus_mock.assert_not_called()
        self.click.assert_not_called()
        self.submit.assert_called_once()

    def test_user_switching_windows_stops_before_writing_or_submitting(self):
        connection,value,invoke=self.setup_sender()
        with patch('windows_sender.current_foreground',return_value=321):
            with self.assertRaisesRegex(ValueError,'窗口已切换'):
                connection.send('synthetic','123')
        value.SetValue.assert_not_called();self.submit.assert_not_called()

    def test_uncleared_legacy_draft_cannot_report_success_from_an_empty_value_channel(self):
        connection,value,invoke=self.setup_sender()
        def stale():
            value.Value=''
            connection.controls.return_value[0].GetLegacyIAccessiblePattern.return_value.Value='synthetic'
        invoke.Invoke.side_effect=stale
        with patch('windows_sender.time.monotonic',side_effect=[0,0,0,6]):
            with self.assertRaises(SubmissionUnknown):connection.send('synthetic')
        self.submit.assert_called_once()

    def test_old_identical_message_cannot_confirm_a_failed_submission(self):
        connection,value,invoke=self.setup_sender()
        invoke.Invoke.side_effect=None
        with patch('windows_sender.time.monotonic',side_effect=[0,0,0,6]):
            with self.assertRaises(SubmissionUnknown):connection.send('synthetic')
        self.submit.assert_called_once()

    def test_history_windows_do_not_make_main_chat_window_ambiguous(self):
        from windows_sender import wechat_windows
        main=Mock(Name='微信',AutomationId='',ClassName='mmui::MainWindow')
        history=Mock(Name='微信',AutomationId='',ClassName='mmui::MainWindow')
        shell=Mock(AutomationId='MainView');shell.GetChildren.return_value=[]
        main.GetChildren.return_value=[shell];history.GetChildren.return_value=[]
        auto=Mock();auto.GetRootControl.return_value.GetChildren.return_value=[main,history]
        with patch('windows_sender.genuine_wechat',return_value=True):
            self.assertEqual(wechat_windows(auto),[main])

    def test_background_press_posts_only_to_verified_window_without_global_input(self):
        self.submit_patch.stop()
        from windows_sender import background_submit
        from ctypes import wintypes, cast, POINTER
        from unittest.mock import call
        button=Mock(IsEnabled=True,IsOffscreen=True)
        window=button.GetTopLevelControl.return_value;window.NativeWindowHandle=123
        rect=button.BoundingRectangle;rect.width.return_value=60;rect.height.return_value=30;rect.xcenter.return_value=300;rect.ycenter.return_value=400
        user32=Mock()
        def convert(_handle, pointer):
            point=cast(pointer,POINTER(wintypes.POINT)).contents;point.x=20;point.y=30;return 1
        user32.ScreenToClient.side_effect=convert
        user32.PostMessageW.return_value=1
        with patch('windows_sender.genuine_wechat',return_value=True),patch('windows_sender.user32',user32),patch('windows_sender.time.sleep'):
            background_submit(button)
        button.GetLegacyIAccessiblePattern.return_value.DoDefaultAction.assert_called_once_with(waitTime=.05)
        user32.PostMessageW.assert_not_called()
        user32.SetForegroundWindow.assert_not_called();user32.SetCursorPos.assert_not_called();button.Click.assert_not_called()

    def qt_submission(self):
        from ctypes import wintypes, cast, POINTER
        from windows_sender import GuiThreadInfo
        editor = Mock(ClassName='mmui::ChatInputField', AutomationId='MainView.chat_input_field')
        button = Mock(IsEnabled=True,IsOffscreen=False,ControlTypeName='ButtonControl',Name='发送')
        window = Mock(NativeWindowHandle=123, ProcessId=42)
        editor.GetTopLevelControl.return_value = window
        button.GetTopLevelControl.return_value = window
        editor.GetValuePattern.return_value.Value = 'synthetic'
        editor.GetLegacyIAccessiblePattern.return_value.Value = 'synthetic'
        user32 = Mock()
        def thread(_handle, pointer):
            cast(pointer, POINTER(wintypes.DWORD)).contents.value = 42
            return 7
        def info(_thread, pointer):
            cast(pointer, POINTER(GuiThreadInfo)).contents.hwndFocus = 99
            return 1
        user32.GetWindowThreadProcessId.side_effect = thread
        user32.GetGUIThreadInfo.side_effect = info
        user32.GetAncestor.return_value = 123
        user32.MapVirtualKeyW.return_value = 0x1C
        user32.PostMessageW.return_value = 1
        return editor, button, user32

    def test_qt_send_posts_exactly_one_return_pair_to_the_verified_input(self):
        self.submit_patch.stop()
        from windows_sender import background_submit
        from unittest.mock import call
        editor, button, user32 = self.qt_submission()
        with patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.user32', user32):
            self.assertEqual(background_submit(button, editor, text='synthetic'), 'enter')
        self.assertEqual(user32.PostMessageW.call_args_list, [call(99, 0x100, 13, 0x1C0001), call(99, 0x101, 13, 0xC01C0001)])
        button.GetLegacyIAccessiblePattern.assert_not_called()
        button.GetInvokePattern.assert_not_called()
        user32.SetForegroundWindow.assert_not_called()
        user32.SetCursorPos.assert_not_called()
        editor.SetFocus.assert_not_called()

    def test_qt_return_rejects_a_draft_changed_after_readback(self):
        self.submit_patch.stop()
        from windows_sender import background_submit, SubmissionNotAttempted
        editor, button, user32 = self.qt_submission()
        editor.GetLegacyIAccessiblePattern.return_value.Value = 'user changed draft'
        with patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.user32', user32):
            with self.assertRaises(SubmissionNotAttempted):
                background_submit(button, editor, text='synthetic')
        user32.PostMessageW.assert_not_called()

    def test_qt_return_rejects_a_different_button_window(self):
        self.submit_patch.stop()
        from windows_sender import background_submit, SubmissionNotAttempted
        editor, button, user32 = self.qt_submission()
        button.GetTopLevelControl.return_value = Mock(NativeWindowHandle=456)
        with patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.user32', user32):
            with self.assertRaises(SubmissionNotAttempted):
                background_submit(button, editor)
        user32.PostMessageW.assert_not_called()

    def test_qt_return_queue_rejection_is_not_an_uncertain_send(self):
        self.submit_patch.stop()
        from windows_sender import background_submit, SubmissionNotAttempted
        editor, button, user32 = self.qt_submission()
        user32.PostMessageW.return_value = 0
        with patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.user32', user32):
            with self.assertRaises(SubmissionNotAttempted):
                background_submit(button, editor)
        self.assertEqual(user32.PostMessageW.call_count, 1)
        button.GetLegacyIAccessiblePattern.assert_not_called()

    def test_qt_return_partial_dispatch_is_uncertain_and_never_falls_back(self):
        self.submit_patch.stop()
        from windows_sender import background_submit
        editor, button, user32 = self.qt_submission()
        user32.PostMessageW.side_effect = [1, 0]
        with patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.user32', user32):
            with self.assertRaises(SubmissionUnknown):
                background_submit(button, editor)
        self.assertEqual(user32.PostMessageW.call_count, 2)
        button.GetLegacyIAccessiblePattern.assert_not_called()

    def test_send_preserves_connection_and_draft_when_submission_was_not_attempted(self):
        from windows_sender import SubmissionNotAttempted
        connection, value, invoke = self.setup_sender()
        self.submit.side_effect = SubmissionNotAttempted('queue rejected before Return')
        with self.assertRaises(SubmissionNotAttempted):
            connection.send('synthetic')
        self.assertEqual(connection.chat, '合成测试会话')
        self.assertEqual(value.Value, 'synthetic')
        invoke.Invoke.assert_not_called()

    def test_send_key_guard_waits_for_modifiers_without_injecting_keys(self):
        self.keys_patch.stop()
        from windows_sender import wait_for_send_keys
        user32 = Mock()
        user32.GetAsyncKeyState.side_effect = [0, 0x8000, 0, 0, 0, 0, 0, 0]
        with patch('windows_sender.user32', user32), patch('windows_sender.time.sleep') as sleep:
            wait_for_send_keys()
        sleep.assert_called_once_with(.025)
        user32.PostMessageW.assert_not_called()

    def test_send_key_guard_refuses_a_held_return_instead_of_changing_the_shortcut(self):
        self.keys_patch.stop()
        from windows_sender import wait_for_send_keys, SubmissionNotAttempted
        user32 = Mock()
        user32.GetAsyncKeyState.return_value = 0x8000
        with patch('windows_sender.user32', user32), patch('windows_sender.time.monotonic', side_effect=[0, 1]):
            with self.assertRaises(SubmissionNotAttempted):
                wait_for_send_keys()
        user32.PostMessageW.assert_not_called()

    def test_background_input_targets_existing_editor_and_never_posts_send_shortcuts(self):
        self.write_patch.stop()
        from windows_sender import write_background_input,GuiThreadInfo
        from ctypes import cast,POINTER
        editor=Mock(HasKeyboardFocus=True);window=editor.GetTopLevelControl.return_value;window.NativeWindowHandle=123;window.ProcessId=42
        user32=Mock();user32.GetAncestor.return_value=123
        def thread(_handle,pointer):cast(pointer,POINTER(wintypes.DWORD)).contents.value=42;return 7
        from ctypes import wintypes
        user32.GetWindowThreadProcessId.side_effect=thread
        def info(_thread,pointer):cast(pointer,POINTER(GuiThreadInfo)).contents.hwndFocus=99;return 1
        user32.GetGUIThreadInfo.side_effect=info;user32.PostMessageW.return_value=1
        with patch('windows_sender.genuine_wechat',return_value=True),patch('windows_sender.user32',user32),patch('windows_sender.time.sleep'):
            write_background_input(editor,'中\n🙂')
        self.assertEqual([c.args[1] for c in user32.PostMessageW.call_args_list],[0x0102]*4)
        self.assertEqual([c.args[2] for c in user32.PostMessageW.call_args_list],[ord('中'),0x2028,0xd83d,0xde42])
        self.assertTrue(all(c.args[0]==99 for c in user32.PostMessageW.call_args_list))
        window.SetActive.assert_not_called();editor.SetFocus.assert_not_called()

    def test_blocked_control_is_never_clicked(self):
        self.click_patch.stop()
        from windows_sender import verified_click
        control = Mock(IsOffscreen=True, IsEnabled=True)
        with patch('windows_sender.genuine_wechat', return_value=True):
            with self.assertRaisesRegex(ValueError, '不可点击'):
                verified_click(control)
        control.Click.assert_not_called()

    def test_legacy_accessible_patterns_are_used_without_keyboard_or_clipboard(self):
        from windows_sender import value_pattern, button_action
        editor=Mock();editor.GetValuePattern.return_value=None
        self.assertIs(value_pattern(editor),editor.GetLegacyIAccessiblePattern.return_value)
        button=Mock();button.GetInvokePattern.return_value=None
        button_action(button)()
        button.GetLegacyIAccessiblePattern.return_value.DoDefaultAction.assert_called_once()

    def test_placeholder_suffix_is_not_treated_as_part_of_recipient(self):
        self.assertEqual(clean_chat('文件传输助手按住鼠标 语音输入文字'), '文件传输助手')
        self.assertEqual(clean_chat('合成好友长按鼠标语音输入'), '合成好友')
        self.assertEqual(clean_chat('合成语音输入爱好者'), '合成语音输入爱好者')

    def test_separate_qt_root_requires_one_complete_composer_for_the_exact_chat(self):
        from windows_sender import ClientUnavailable
        auto = Mock()
        root = Mock(NativeWindowHandle=501)
        root.GetChildren.return_value = []
        nested = Mock()
        heading = Mock(Name='合成测试会话', AutomationId='current_chat_name_label', IsOffscreen=False)
        editor = Mock(Name='输入消息', AutomationId='chat_input_field', ClassName='mmui::ChatInput',
                      ControlTypeName='EditControl', IsOffscreen=False)
        button = Mock(Name='发送', ControlTypeName='ButtonControl', IsOffscreen=False)
        for control in (heading, editor, button):
            control.GetChildren.return_value = []
        nested.GetChildren.return_value = [heading, editor, button]
        auto.ControlFromHandle.return_value = root
        connection = WeChatConnection()
        with patch('windows_sender.require_client_window'), patch('windows_sender.native_child_roots', return_value=[nested]):
            self.assertEqual(connection.read_composer(auto, root, '合成测试会话', False, None), (editor, button))
            with self.assertRaises(ClientUnavailable) as mismatched:
                connection.read_composer(auto, root, '另一个会话', False, None)
            self.assertEqual(mismatched.exception.reason, 'conversation-mismatch')
        with patch('windows_sender.require_client_window'), patch('windows_sender.native_child_roots', return_value=[nested, nested]):
            with self.assertRaises(ClientUnavailable) as ambiguous:
                connection.read_composer(auto, root, '合成测试会话', False, None)
            self.assertEqual(ambiguous.exception.reason, 'controls-unavailable')

    def test_readonly_probes_skip_virtual_sessions_and_message_history(self):
        from windows_sender import descendants
        def node(identifier, children=()):
            item=Mock(AutomationId=identifier)
            item.GetChildren.return_value=list(children)
            return item
        rows=[node('session_item_'+str(i)) for i in range(1000)]
        sessions=node('MainView.session_list',rows)
        messages=node('chat_message_list',[node('message')])
        editor=node('chat_input_field')
        root=node('MainView',[sessions,messages,editor])
        self.assertEqual(list(descendants(root,skip_sessions=True)),[root,sessions,messages,editor])
        sessions.GetChildren.assert_not_called();messages.GetChildren.assert_not_called()
        self.assertIn(rows[0],list(descendants(root)))

    def test_a_restarted_wechat_process_invalidates_the_old_native_binding(self):
        from windows_sender import WeChatClientChanged
        connection=WeChatConnection();connection.chat='合成测试会话';connection.client_pid=42
        with patch.dict(sys.modules,{'uiautomation':Mock()}),patch('windows_sender.wechat_windows',return_value=[Mock(ProcessId=84)]):
            with self.assertRaises(WeChatClientChanged):connection.controls(connection.chat)

    def test_process_replacement_is_reported_as_disconnected_not_uncertain(self):
        import io,json
        from windows_sender import run,WeChatClientChanged
        connection=Mock(chat='合成测试会话')
        connection.controls.side_effect=WeChatClientChanged('process replaced')
        output=io.StringIO()
        with patch('windows_sender.WeChatConnection',return_value=connection),patch('windows_sender.sys.stdin',Mock(buffer=io.BytesIO(b'{"id":1,"method":"status"}\n'))),patch('windows_sender.sys.stdout',output):run()
        result=json.loads(output.getvalue().splitlines()[-1])
        self.assertTrue(result['disconnected']);self.assertFalse(result['uncertain'])


    def test_qt_disabled_button_does_not_dispatch_return(self):
        self.submit_patch.stop()
        from windows_sender import background_submit,SubmissionNotAttempted
        editor,button,user32=self.qt_submission();button.IsEnabled=False
        with patch('windows_sender.genuine_wechat',return_value=True),patch('windows_sender.user32',user32):
            with self.assertRaises(SubmissionNotAttempted):background_submit(button,editor,text='synthetic')
        button.GetInvokePattern.assert_not_called()


    def test_qt_return_uses_no_screen_geometry_for_an_offscreen_control(self):
        self.submit_patch.stop()
        from windows_sender import background_submit
        editor,button,user32=self.qt_submission();button.IsOffscreen=True
        with patch('windows_sender.genuine_wechat',return_value=True),patch('windows_sender.user32',user32):
            background_submit(button,editor,text='synthetic')
        self.assertEqual(user32.PostMessageW.call_count,2)
        button.GetInvokePattern.assert_not_called()
        user32.ScreenToClient.assert_not_called();user32.SetCursorPos.assert_not_called()


class SubmissionScopeTests(unittest.TestCase):
    def setUp(self):
        self.editor = Mock(ClassName='mmui::ChatInputField', AutomationId='chat_input_field', HasKeyboardFocus=False)
        self.editor.GetTopLevelControl.return_value = Mock(NativeWindowHandle=123)
        self.user32 = Mock()
        self.user32.IsWindowEnabled.return_value = True
        self.user32.IsIconic.return_value = False
        self.user32.SendMessageTimeoutW.side_effect = self.notify
        self.addCleanup(patch.stopall)
        patch('windows_sender.user32', self.user32).start()
        patch('windows_sender.current_foreground', return_value=456).start()
        patch('windows_sender.genuine_wechat', return_value=True).start()
        patch('windows_sender.background_input_target', return_value=123).start()

    def notify(self, _hwnd, message, *_args):
        self.editor.HasKeyboardFocus = message == 7
        return 1

    def test_scope_restores_internal_focus_after_receipt_without_global_input(self):
        from windows_sender import background_submission_scope
        with background_submission_scope(self.editor, 456):
            self.assertTrue(self.editor.HasKeyboardFocus)
            self.assertEqual(self.user32.SendMessageTimeoutW.call_count, 1)
        self.assertFalse(self.editor.HasKeyboardFocus)
        self.assertEqual([call.args[1] for call in self.user32.SendMessageTimeoutW.call_args_list], [7, 8])
        self.user32.SetForegroundWindow.assert_not_called()
        self.user32.SetFocus.assert_not_called()
        self.user32.SendInput.assert_not_called()
        self.user32.PostMessageW.assert_not_called()

    def test_scope_restores_on_submit_failure_without_retry(self):
        from windows_sender import background_submission_scope
        with self.assertRaises(SubmissionUnknown):
            with background_submission_scope(self.editor, 456):
                raise SubmissionUnknown('fixture failed')
        self.assertFalse(self.editor.HasKeyboardFocus)
        self.assertEqual(self.user32.SendMessageTimeoutW.call_count, 2)

    def test_focus_timeout_never_enters_submission_and_still_restores(self):
        from windows_sender import background_submission_scope, SubmissionNotAttempted
        self.user32.SendMessageTimeoutW.side_effect = [0, 1]
        entered = False
        with self.assertRaises(SubmissionNotAttempted):
            with background_submission_scope(self.editor, 456):
                entered = True
        self.assertFalse(entered)
        self.assertEqual([call.args[1] for call in self.user32.SendMessageTimeoutW.call_args_list], [7, 8])

    def test_cleanup_timeout_queues_only_focus_restoration_not_a_send(self):
        from windows_sender import background_submission_scope
        def notify(hwnd, message, *args):
            if message == 8: return 0
            return self.notify(hwnd, message, *args)
        self.user32.SendMessageTimeoutW.side_effect = notify
        with background_submission_scope(self.editor, 456): pass
        self.user32.PostMessageW.assert_called_once_with(123, 8, 456, 0)

    def test_actual_user_focus_in_wechat_is_not_overridden_by_cleanup(self):
        from windows_sender import background_submission_scope
        with background_submission_scope(self.editor, 456):
            patch('windows_sender.current_foreground', return_value=123).start()
        self.assertEqual(self.user32.SendMessageTimeoutW.call_count, 1)

    def test_existing_internal_focus_is_left_untouched(self):
        from windows_sender import background_submission_scope
        self.editor.HasKeyboardFocus = True
        with background_submission_scope(self.editor, 456): pass
        self.user32.SendMessageTimeoutW.assert_not_called()

    def test_minimized_or_modal_blocked_window_never_gets_synthetic_focus(self):
        from windows_sender import background_submission_scope, SubmissionNotAttempted
        for iconic, enabled in [(True, True), (False, False)]:
            self.user32.IsIconic.return_value = iconic
            self.user32.IsWindowEnabled.return_value = enabled
            with self.assertRaises(SubmissionNotAttempted):
                with background_submission_scope(self.editor, 456): self.fail('must not submit')
        self.user32.SendMessageTimeoutW.assert_not_called()

    def test_foreground_change_before_scoping_does_not_send_notifications(self):
        from windows_sender import background_submission_scope
        with self.assertRaisesRegex(ValueError, '窗口已切换'):
            with background_submission_scope(self.editor, 789): self.fail('must not submit')
        self.user32.SendMessageTimeoutW.assert_not_called()


if __name__ == '__main__':
    unittest.main(verbosity=2)
