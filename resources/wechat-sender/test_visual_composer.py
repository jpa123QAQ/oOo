"""Regression tests with synthetic pixels only, no real accounts or input."""
import unittest
from unittest.mock import Mock, patch
from PIL import Image, ImageDraw, ImageFont
import visual_composer as vc


class VisualComposerTests(unittest.TestCase):
    def setUp(self):
        self.app = vc.CanvasComposer(1, '示例会话', lambda: None)
        self.frame = vc.Frame(300, 369, 932, 502, 1)
        self.app.frame = self.frame
        self.clear = Image.new('RGB', (944, 515), '#202020')
        self.caret = self.clear.copy()
        ImageDraw.Draw(self.caret).rectangle((314, 380, 315, 397), fill='green')
        self.typed = self.caret.copy()
        draw = ImageDraw.Draw(self.typed)
        draw.text((332, 380), 'demo', fill='white')
        draw.rectangle((874, 469, 922, 496), fill='green')
        self.app.click = Mock()

    def test_restore_rechecks_only_the_title_before_typing(self):
        self.app.inspect = Mock(side_effect=[vc.WrongConversation('pending'), self.clear])
        self.app.verify_connection()
        self.assertEqual(self.app.inspect.call_count, 2)
        self.app.click.assert_not_called()

    def test_stable_mismatch_never_clicks(self):
        self.app.inspect = Mock(side_effect=vc.WrongConversation('different'))
        with self.assertRaises(vc.WrongConversation):
            self.app.verify_connection()
        self.assertEqual(self.app.inspect.call_count, 2)
        self.app.click.assert_not_called()

    def test_name_must_be_complete(self):
        image = self.clear.copy()
        ImageDraw.Draw(image).rectangle((300, 44, 350, 59), fill='white')
        for found in ('示例会话二', '示例', '示例会话(12)', '示例会话…', '示例会活'):
            with patch.object(vc, 'lines', return_value=[(found, 8)]):
                with self.assertRaises(vc.WrongConversation):
                    vc.verify_title(image, self.frame, '示例会话')

    def test_font_scaling_and_header_alignment(self):
        try:
            vc.recognition_engine()
            ImageFont.truetype('msyh.ttc', 14)
        except (OSError, ImportError, vc.VisualUnavailable):
            self.skipTest('requires Windows Chinese OCR and Microsoft YaHei')
        for scale in (1, 1.25, 1.5):
            frame = vc.Frame(round(300 * scale), 200, round(892 * scale), 320, scale)
            font = ImageFont.truetype('msyh.ttc', round(14 * scale))
            for offset in (-3, 1, 4, 10):
                bg, fg = ('#1f1f20', '#ededee') if offset in (1, 4) else ('#f6f6f6', '#151516')
                for name in ('星小雨', '小林', '文件传输助手', '月光海', '林晓云'):
                    image = Image.new('RGB', (round(910*scale), round(350*scale)), bg)
                    ImageDraw.Draw(image).text((round((300 + offset)*scale), round(54*scale)),
                                               name, fill=fg, font=font, anchor='lm')
                    with self.subTest(scale=scale, offset=offset, name=name):
                        vc.verify_title(image, frame, name)

    def test_two_pixel_caret_must_blink_before_writing(self):
        self.app.inspect = Mock(return_value=self.clear)
        self.app.require_empty(self.caret)
        self.app.inspect.assert_called_once()

    def test_occupied_draft_is_preserved(self):
        self.app.inspect = Mock(return_value=self.typed)
        with self.assertRaises(vc.VisualUnavailable):
            self.app.prepare('demo')
        self.app.click.assert_not_called()

    def test_changed_title_cancels_before_click(self):
        changed = self.typed.copy()
        ImageDraw.Draw(changed).text((305, 43), 'another', fill='white')
        self.app.inspect = Mock(return_value=self.typed)
        self.app.capture = Mock(return_value=changed)
        with patch.object(vc, 'detect_frame', return_value=self.frame), patch.object(vc, 'reads_message', return_value=True):
            with self.assertRaises(vc.VisualUnavailable):
                self.app.submit_verified('demo')
        self.app.click.assert_not_called()

    def test_ambiguous_result_does_not_retry(self):
        self.app.inspect = Mock(return_value=self.typed)
        self.app.capture = Mock(side_effect=[self.typed, OSError()])
        with patch.object(vc, 'detect_frame', return_value=self.frame), patch.object(vc, 'reads_message', return_value=True):
            with self.assertRaises(vc.PendingSubmission):
                self.app.submit_verified('demo')
        self.app.click.assert_called_once_with(self.frame.send_point)

    def test_blink_before_ocr_and_button_press(self):
        other = self.typed.copy()
        ImageDraw.Draw(other).rectangle((314, 380, 315, 397), fill='#202020')
        self.app.inspect = Mock(return_value=self.typed)
        self.app.capture = Mock(side_effect=[other, self.typed, other, self.clear])
        self.app.has_new_message = Mock(return_value=True)
        with patch.object(vc, 'detect_frame', return_value=self.frame), patch.object(vc, 'verify_title'), patch.object(vc, 'reads_message', side_effect=[False, True]):
            self.assertIn('回显', self.app.submit_verified('demo'))
        self.app.click.assert_called_once_with(self.frame.send_point)

    def test_previous_bubble_is_not_confirmation(self):
        self.assertFalse(self.app.has_new_message(self.typed, self.clear, 'demo'))


if __name__ == '__main__':
    unittest.main()
