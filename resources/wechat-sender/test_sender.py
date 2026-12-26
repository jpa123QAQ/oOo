import io
import json
import sys
import unittest
from unittest.mock import Mock, patch

from windows_sender import CHAT_POPOUT_CLASS, ClientUnavailable, SubmissionNotAttempted, SubmissionUnknown, WeChatClientChanged, WeChatConnection, clean_chat, run


class SenderTests(unittest.TestCase):
    def setUp(self):
        self.foreground = patch('windows_sender.current_foreground', return_value=9).start()
        patch('windows_sender.require_client_window').start()
        self.addCleanup(patch.stopall)
        self.window = Mock(NativeWindowHandle=123, ProcessId=42)
        self.editor = Mock(Name='合成测试会话', HasKeyboardFocus=False)
        self.value = Mock(Value='', IsReadOnly=False)
        self.legacy = Mock(Value='')
        self.editor.GetValuePattern.return_value = self.value
        self.editor.GetLegacyIAccessiblePattern.return_value = self.legacy
        self.button = Mock(IsEnabled=True, IsOffscreen=False)
        self.button.GetLegacyIAccessiblePattern.return_value = None
        self.invoke = self.button.GetInvokePattern.return_value.Invoke

        def stage(text, **_):
            self.value.Value = text

        def submit(**_):
            self.value.Value = ''
            self.legacy.Value = ''
            return True

        self.value.SetValue.side_effect = stage
        self.invoke.side_effect = submit
        self.connection = WeChatConnection()
        self.connection.chat = '合成测试会话'
        self.connection.client_hwnd = 123
        self.connection.client_pid = 42
        self.connection.window = Mock(return_value=self.window)
        self.connection.locate = Mock(return_value=(self.editor, self.button))
        self.connection.controls = Mock(return_value=(self.editor, self.button))

    def test_repeat_canvas_connection_requires_new_read_only_proof(self):
        self.window.ClassName = 'Qt5QWindowIcon'
        c = self.connection
        c.mode, c.canvas = 'direct', True
        c.visual_action = Mock()
        c.connect(c.chat, True)
        c.visual_action.assert_called_once_with(self.window,9,allow_switch=False)
        c.locate.assert_not_called()
        c.visual_action.side_effect = ClientUnavailable('conversation-mismatch','mismatch')
        c.connect(c.chat, True)
        c.locate.assert_called_once()
        self.assertFalse(c.canvas)
        c.canvas = True
        c.connect('different',True)
        self.assertEqual(c.visual_action.call_count,2)
        self.invoke.assert_not_called()

    def test_matching_draft_confirmation_is_explicit_bound_and_single_use(self):
        from windows_sender import MatchingDraft
        self.value.Value = '6767676767'
        with self.assertRaises(MatchingDraft):
            self.connection.send(self.value.Value)
        self.invoke.assert_not_called()
        self.assertIn('客户端',self.connection.send('6767676767',confirm=True))
        with self.assertRaises(SubmissionNotAttempted):
            self.connection.send('6767676767',confirm=True)
        self.value.SetValue.assert_not_called()
        self.invoke.assert_called_once()

    def test_change_or_removal_during_review_never_writes_or_submits(self):
        from windows_sender import MatchingDraft
        for changed in ('','changed','text '):
            self.value.Value='text'
            with self.assertRaises(MatchingDraft):
                self.connection.send('text')
            self.value.Value=changed
            with self.assertRaises(SubmissionNotAttempted):
                self.connection.send('text',confirm=True)
        self.value.SetValue.assert_not_called()
        self.invoke.assert_not_called()

    def test_background_send_confirms_draft_and_invokes_once_without_focusing(self):
        self.assertIn('客户端', self.connection.send(' 中文\n🙂 '))
        self.value.SetValue.assert_called_once_with(' 中文\n🙂 ', waitTime=0)
        self.invoke.assert_called_once_with(waitTime=0)
        self.assertFalse(self.value.Value)
        self.editor.SetFocus.assert_not_called()
        self.button.Click.assert_not_called()
        self.assertEqual(self.foreground.return_value, 9)

    def test_disabled_button_can_become_ready_after_two_matching_draft_reads(self):
        disabled = Mock(IsEnabled=False, IsOffscreen=False)
        normal = self.editor, self.button
        self.connection.controls.side_effect = [normal] + [(self.editor, disabled)] * 4 + [normal] * 4
        self.assertIn('客户端', self.connection.send('延迟可用'))
        self.value.SetValue.assert_called_once()
        self.invoke.assert_called_once()

    def test_button_never_enabled_does_not_trigger_submit_or_rewrite(self):
        self.button.IsEnabled = False
        with patch('windows_sender.time.monotonic', side_effect=[0, 0, 3]):
            with self.assertRaisesRegex(SubmissionNotAttempted, '按钮未就绪'):
                self.connection.send('尚未启用')
        self.value.SetValue.assert_called_once()
        self.invoke.assert_not_called()

    def test_delayed_accessibility_tree_is_rechecked_without_selecting_twice(self):
        connection = WeChatConnection()
        connection.window = Mock(return_value=self.window)
        connection.read_composer = Mock(side_effect=[ClientUnavailable('composer-not-exposed', 'wait'),
            ClientUnavailable('controls-unavailable', 'wait'), (self.editor, self.button)])
        connection.select_chat = Mock()
        with patch('windows_sender.time.sleep'):
            connection.connect('合成测试会话', allow_select=True)
        connection.select_chat.assert_not_called()
        self.value.SetValue.assert_not_called()
        self.assertEqual(connection.mode, 'direct')

    def test_passive_qt_probe_verifies_without_selecting_or_writing(self):
        c = self.connection
        self.window.ClassName = 'Qt6QWindowIcon'
        c.locate.side_effect = ClientUnavailable('composer-not-exposed', 'native controls missing')
        c.visual_action = Mock()
        c.connect(c.chat, allow_select=False)
        self.assertTrue(c.canvas)
        self.assertEqual(c.mode, 'direct')
        c.visual_action.assert_called_once_with(self.window, 9, allow_switch=False)
        c.visual_action.side_effect = ClientUnavailable('conversation-mismatch', 'changed')
        with self.assertRaises(ClientUnavailable):
            c.connect(c.chat, allow_select=False)
        self.assertFalse(c.canvas)
        self.assertEqual(c.mode, 'window')
        c.visual_action.assert_called_with(self.window, 9, allow_switch=False)
        self.invoke.assert_not_called()
        self.value.SetValue.assert_not_called()

    def test_no_passive_fallback_for_wrong_or_ambiguous_native_controls(self):
        c = self.connection
        self.window.ClassName = 'Qt6QWindowIcon'
        c.visual_action = Mock()
        for reason in ('conversation-mismatch', 'controls-unavailable', 'window-unavailable'):
            c.locate.side_effect = ClientUnavailable(reason, 'blocked')
            with self.assertRaises(ClientUnavailable):
                c.connect(c.chat, allow_select=False)
        c.visual_action.assert_not_called()

    def test_existing_draft_is_preserved_even_if_only_legacy_channel_reports_it(self):
        self.legacy.Value = '已有草稿'
        with self.assertRaises(SubmissionNotAttempted):
            self.connection.send('合成发信')
        self.assertEqual(self.legacy.Value, '已有草稿')
        self.value.SetValue.assert_not_called()
        self.invoke.assert_not_called()

    def test_editor_only_client_does_not_write_a_draft_as_a_send(self):
        self.connection.locate.return_value = (self.editor, None)
        with self.assertRaisesRegex(ClientUnavailable, '发送按钮'):
            self.connection.send('合成发信')
        self.assertEqual(self.connection.mode, 'draft')
        self.value.SetValue.assert_not_called()
        self.invoke.assert_not_called()

    def test_canvas_only_client_refuses_connection_and_never_writes_a_draft(self):
        auto = Mock()
        with patch.dict(sys.modules, {'uiautomation': auto}), \
                patch('windows_sender.composer_controls', return_value=([], [], [])), \
                patch('windows_sender.descendants', return_value=[]):
            connection = WeChatConnection()
            connection.window = Mock(return_value=self.window)
            with self.assertRaises(ClientUnavailable) as unavailable:
                connection.connect('合成测试会话', allow_select=True)
            self.assertEqual(unavailable.exception.reason, 'composer-not-exposed')
            self.assertEqual(connection.mode, 'window')
            with self.assertRaises(ClientUnavailable) as submission:
                connection.send('合成发信')
            self.assertEqual(submission.exception.reason, 'composer-not-exposed')
        self.value.SetValue.assert_not_called()
        self.invoke.assert_not_called()

    def test_passive_connection_does_not_select_any_chat(self):
        self.connection.connect('合成测试会话')
        self.connection.locate.assert_called_once_with(self.window, '合成测试会话', 9, False)

    def test_lost_foreground_observation_before_submission_aborts_without_invoking(self):
        def stage(text, **_):
            self.value.Value = text
            self.foreground.return_value = 8

        self.value.SetValue.side_effect = stage
        with self.assertRaisesRegex(ValueError, '窗口已切换'):
            self.connection.send('合成发信')
        self.invoke.assert_not_called()

    def test_verify_draft_blocks_modified_text_and_never_fires_an_action(self):
        self.value.SetValue.side_effect = lambda *_a, **_kw: setattr(self.value, 'Value', '不同草稿')
        with patch('windows_sender.time.monotonic', side_effect=[0, 3]):
            with self.assertRaises(ValueError):
                self.connection.send('合成发信')
        self.invoke.assert_not_called()
        self.assertEqual(self.value.Value, '不同草稿')

    def test_legacy_send_button_can_supply_a_verified_default_action(self):
        self.button.GetInvokePattern.return_value = None
        legacy_button = Mock(DefaultAction='按下')
        legacy_button.DoDefaultAction.side_effect = self.invoke.side_effect
        self.button.GetLegacyIAccessiblePattern.return_value = legacy_button
        self.assertIn('客户端', self.connection.send('合成验证'))
        legacy_button.DoDefaultAction.assert_called_once_with(waitTime=0)
        self.invoke.assert_not_called()

    def test_unknown_or_failed_invoke_never_retries(self):
        self.invoke.side_effect = None
        self.invoke.return_value = False
        with self.assertRaises(SubmissionUnknown):
            self.connection.send('合成发信')
        self.assertEqual(self.connection.chat, '')
        self.invoke.assert_called_once_with(waitTime=0)
        self.button.Click.assert_not_called()

    def test_button_noop_is_uncertain_and_is_never_retried(self):
        self.invoke.side_effect = None
        self.invoke.return_value = True
        with patch('windows_sender.time.monotonic', side_effect=[0, 0, 0, 6]):
            with self.assertRaises(SubmissionUnknown):
                self.connection.send('合成发信')
        self.invoke.assert_called_once_with(waitTime=0)
        self.assertEqual(self.value.Value, '合成发信')

    def test_new_caption_between_writing_and_sending_aborts(self):
        self.connection.controls.side_effect = [(self.editor, self.button),
            ClientUnavailable('conversation-mismatch', '会话已变更')]
        with self.assertRaises(ClientUnavailable):
            self.connection.send('合成发信')
        self.invoke.assert_not_called()

    def test_selection_requires_one_exact_session_and_uses_native_pattern(self):
        connection = WeChatConnection()
        connection.controls = Mock(return_value=(self.editor, self.button))
        row = Mock(ControlTypeName='ListItemControl', ClassName='', Name='合成测试会话\n预览',
                   AutomationId='list.session_item_42', IsOffscreen=False, IsEnabled=True)
        row.GetInvokePattern.return_value = None
        select = row.GetSelectionItemPattern.return_value.Select
        with patch('windows_sender.descendants', return_value=[row]), \
                patch('windows_sender.composer_controls', return_value=([], [], [])), \
                patch('windows_sender.control_belongs_to_window', return_value=True):
            self.assertEqual(connection.select_chat(Mock(), self.window, '合成测试会话', 9),
                             (self.editor, self.button))
        select.assert_called_once_with(waitTime=0)

    def test_session_cell_without_an_id_requires_an_exact_name_and_action(self):
        connection = WeChatConnection()
        connection.controls = Mock(return_value=(self.editor, self.button))
        row = Mock(ControlTypeName='ListItemControl', ClassName='mmui::ChatSessionCell', Name='合成测试会话\n预览',
                   AutomationId='', IsOffscreen=False, IsEnabled=True)
        row.GetInvokePattern.return_value = None
        select = row.GetSelectionItemPattern.return_value.Select
        with patch('windows_sender.descendants', return_value=[row]), \
                patch('windows_sender.composer_controls', return_value=([], [], [])), \
                patch('windows_sender.control_belongs_to_window', return_value=True):
            with self.assertRaises(ClientUnavailable):
                connection.select_chat(Mock(), self.window, '合成测试', 9)
            self.assertEqual(connection.select_chat(Mock(), self.window, '合成测试会话', 9),
                             (self.editor, self.button))
        select.assert_called_once_with(waitTime=0)
        row.Click.assert_not_called()
        with patch('windows_sender.descendants', return_value=[row, row]), \
                patch('windows_sender.control_belongs_to_window', return_value=True):
            with self.assertRaises(ClientUnavailable):
                connection.select_chat(Mock(), self.window, '合成测试会话', 9)
        select.assert_called_once_with(waitTime=0)

    def test_invalid_text_never_touches_the_composer(self):
        for text in ('', ' ', '\0', '中' * 4000):
            with self.assertRaises(ValueError):
                self.connection.send(text)
        self.connection.locate.assert_not_called()
        self.value.SetValue.assert_not_called()

    def test_removed_foreground_methods_are_rejected_by_the_worker(self):
        output = io.StringIO()
        requests = b'{"id":1,"method":"open"}\n{"id":2,"method":"handoff","text":"synthetic"}\n'
        with patch('windows_sender.sys.stdin', Mock(buffer=io.BytesIO(requests))), patch('windows_sender.sys.stdout', output):
            run()
        ready, *results = [json.loads(line) for line in output.getvalue().splitlines()]
        self.assertEqual(ready['protocol'], 2)
        self.assertTrue(all(not item['success'] for item in results))

    def test_transient_native_status_failure_retains_the_binding(self):
        output = io.StringIO()
        self.connection.status = Mock(side_effect=ClientUnavailable('controls-unavailable', 'temporary'))
        request = b'{"id":1,"method":"status"}\n'
        with patch('windows_sender.WeChatConnection', return_value=self.connection), \
                patch('windows_sender.sys.stdin', Mock(buffer=io.BytesIO(request))), patch('windows_sender.sys.stdout', output):
            run()
        reply = json.loads(output.getvalue().splitlines()[-1])
        self.assertTrue(reply['recovering'])
        self.assertFalse(reply['disconnected'])

    def test_line_endings_normalize_without_trimming_spaces_or_changing_content(self):
        from windows_sender import normalize_input
        self.assertEqual(normalize_input(' 中文\r\n🙂\u2029尾 '), ' 中文\n🙂\n尾 ')
        self.assertNotEqual(normalize_input(' text '), 'text')

    def test_mixed_accessibility_value_patterns_retain_only_a_writable_pattern(self):
        from windows_sender import value_pattern
        editor = Mock()
        editor.GetValuePattern.return_value.IsReadOnly = True
        legacy = Mock(State=0)
        editor.GetLegacyIAccessiblePattern.return_value = legacy
        self.assertIs(value_pattern(editor), legacy)
        legacy.State = 0x40
        self.assertIsNone(value_pattern(editor))

    def test_qt_editor_and_button_prefer_their_own_accessible_actions(self):
        from windows_sender import MSAA_TEXT, button_action, value_pattern
        self.legacy.Role, self.legacy.State = MSAA_TEXT, 0
        self.assertIs(value_pattern(self.editor), self.legacy)
        self.legacy.State = 0x40
        self.assertIsNone(value_pattern(self.editor))
        legacy_button = Mock(DefaultAction='按')
        self.button.GetLegacyIAccessiblePattern.return_value = legacy_button
        self.assertIs(button_action(self.button), legacy_button.DoDefaultAction)
        legacy_button.DefaultAction = ''
        self.assertIs(button_action(self.button), self.invoke)

    def test_editor_and_visible_chat_heading_must_match_same_conversation(self):
        from windows_sender import ClientUnavailable
        title = Mock(Name='另一个合成会话', AutomationId='view.current_chat_name_label', IsOffscreen=False)
        editor = Mock(Name='合成测试会话', ClassName='mmui::ChatInputField',
                      AutomationId='chat_input_field', IsOffscreen=False, ControlTypeName='EditControl')
        button = Mock(Name='发送（S）', IsOffscreen=False, ControlTypeName='ButtonControl')
        window = Mock(Name='微信', NativeWindowHandle=123, ProcessId=42)
        window.GetChildren.return_value = [title, editor, button]
        for element in (editor, button, title):
            element.ProcessId = window.ProcessId
            element.GetChildren.return_value = []
            element.GetTopLevelControl.return_value = window
        auto = Mock()
        auto.GetRootControl.return_value.GetChildren.return_value = [window]
        auto.ControlFromHandle.return_value = window
        with patch.dict(sys.modules, {'uiautomation': auto}), patch('windows_sender.genuine_wechat', return_value=True), patch('windows_sender.require_client_window'):
            with self.assertRaises(ClientUnavailable) as rejected:
                WeChatConnection().connect('合成测试会话')
            self.assertEqual(rejected.exception.reason, 'conversation-mismatch')
            title.Name = '合成测试会话'
            connection = WeChatConnection()
            connection.connect('合成测试会话')
            self.assertEqual((connection.client_pid, connection.client_hwnd), (42, 123))
            from windows_sender import WeChatClientChanged
            window.NativeWindowHandle = 234
            with self.assertRaises(WeChatClientChanged):
                connection.controls('合成测试会话')

    def test_history_windows_do_not_make_main_chat_window_ambiguous(self):
        from windows_sender import wechat_windows
        main=Mock(Name='微信',AutomationId='',ClassName='mmui::MainWindow')
        history=Mock(Name='微信',AutomationId='',ClassName='mmui::MainWindow')
        shell=Mock(AutomationId='MainView');shell.GetChildren.return_value=[]
        main.GetChildren.return_value=[shell];history.GetChildren.return_value=[]
        auto=Mock();auto.GetRootControl.return_value.GetChildren.return_value=[main,history]
        with patch('windows_sender.genuine_wechat',return_value=True):
            self.assertEqual(wechat_windows(auto),[main])

    def test_already_open_chat_window_is_bound_by_exact_title_and_process(self):
        main = Mock(Name='微信', ClassName='mmui::MainWindow', ProcessId=42, NativeWindowHandle=123)
        popout = Mock(Name='合成测试会话', ClassName=CHAT_POPOUT_CLASS, ProcessId=42,
                      NativeWindowHandle=501, IsOffscreen=False)
        other_account = Mock(Name='合成测试会话', ClassName=CHAT_POPOUT_CLASS, ProcessId=81,
                             NativeWindowHandle=502, IsOffscreen=False)
        auto = Mock()
        auto.GetRootControl.return_value.GetChildren.return_value = [main, other_account, popout]
        auto.ControlFromHandle.return_value = popout
        self.editor.Name = '输入消息'
        with patch.dict(sys.modules, {'uiautomation': auto}), \
                patch('windows_sender.genuine_wechat', return_value=True), \
                patch('windows_sender.composer_controls', return_value=([self.editor], [self.button], [])), \
                patch('windows_sender.control_belongs_to_window', return_value=True):
            connection = WeChatConnection()
            connection.connect('合成测试会话', allow_select=True)
            self.assertEqual(connection.client_hwnd, 501)
            self.assertEqual(connection.mode, 'direct')
            self.assertIn('客户端', connection.send('合成发送'))
            popout.Name = '另一个会话'
            with self.assertRaises(ClientUnavailable) as mismatched:
                connection.send('拒绝错误收件人')
            self.assertEqual(mismatched.exception.reason, 'conversation-mismatch')
        self.invoke.assert_called_once_with(waitTime=0)
        self.value.SetValue.assert_called_once_with('合成发送', waitTime=0)

    def test_verified_nested_editor_keeps_unrelated_edits_ambiguous(self):
        from windows_sender import unwrap_editor
        wrapper = Mock(ControlTypeName='CustomControl')
        wrapper.GetRuntimeId.return_value = [42, 1]
        self.editor.ControlTypeName = 'EditControl'
        self.editor.GetParentControl.return_value = wrapper
        wrapper.GetParentControl.return_value = None
        self.assertEqual(unwrap_editor([wrapper, self.editor]), [self.editor])
        unrelated = Mock(ControlTypeName='CustomControl')
        unrelated.GetRuntimeId.return_value = [42, 2]
        self.assertEqual(unwrap_editor([unrelated, self.editor]), [unrelated, self.editor])

    def test_placeholder_suffix_is_not_treated_as_part_of_recipient(self):
        self.assertEqual(clean_chat('文件传输助手按住鼠标 语音输入文字'), '文件传输助手')
        self.assertEqual(clean_chat('合成好友长按鼠标语音输入'), '合成好友')
        self.assertEqual(clean_chat('合成语音输入爱好者'), '合成语音输入爱好者')

    def test_controls_split_across_qt_roots_verify_a_single_composer(self):
        from windows_sender import ClientUnavailable
        auto = Mock()
        root = Mock(NativeWindowHandle=501, ProcessId=42)
        root.GetChildren.return_value = []
        first, second = Mock(), Mock()
        heading = Mock(Name='合成测试会话', AutomationId='current_chat_name_label', IsOffscreen=False)
        editor = Mock(Name='输入消息', AutomationId='chat_input_field', ClassName='mmui::ChatInput',
                      ControlTypeName='EditControl', IsOffscreen=False)
        button = Mock(Name='发送（Ctrl+Enter）', ControlTypeName='ButtonControl', IsOffscreen=False)
        for control in (heading, editor, button):
            control.ProcessId = root.ProcessId
            control.GetTopLevelControl.return_value = root
            control.GetChildren.return_value = []
        first.GetChildren.return_value = [heading, editor]
        second.GetChildren.return_value = [button]
        auto.ControlFromHandle.return_value = root
        connection = WeChatConnection()
        with patch('windows_sender.require_client_window'), patch('windows_sender.native_child_roots', return_value=[first, second, first]):
            for role in ('EditControl', 'DocumentControl', 'CustomControl'):
                editor.ControlTypeName = role
                self.assertEqual(connection.read_composer(auto, root, '合成测试会话'), (editor, button))
            with self.assertRaises(ClientUnavailable) as mismatched:
                connection.read_composer(auto, root, '另一个会话')
            self.assertEqual(mismatched.exception.reason, 'conversation-mismatch')
        ambiguous_editor = Mock(Name='输入消息', AutomationId='chat_input_field', ClassName='mmui::ChatInput',
                                ControlTypeName='EditControl', IsOffscreen=False)
        ambiguous_editor.GetChildren.return_value = []
        second.GetChildren.return_value = [button, ambiguous_editor]
        with patch('windows_sender.require_client_window'), patch('windows_sender.native_child_roots', return_value=[first, second]):
            with self.assertRaises(ClientUnavailable) as ambiguous:
                connection.read_composer(auto, root, '合成测试会话')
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
        connection=WeChatConnection();connection.chat='合成测试会话';connection.client_pid=42;connection.client_hwnd=123
        auto = Mock()
        auto.ControlFromHandle.return_value = Mock(ProcessId=84, NativeWindowHandle=123)
        with patch.dict(sys.modules, {'uiautomation': auto}), patch('windows_sender.genuine_wechat', return_value=True):
            with self.assertRaises(WeChatClientChanged):connection.controls(connection.chat)


if __name__ == '__main__':
    unittest.main()
