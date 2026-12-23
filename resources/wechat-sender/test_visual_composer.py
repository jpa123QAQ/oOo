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

    def test_search_hint_with_leading_weixin_caret(self):
        idle = self.clear.copy()
        d = ImageDraw.Draw(idle)
        d.rectangle((100,51,123,61),fill='#888888')
        active = idle.copy()
        ImageDraw.Draw(active).rectangle((98,48,99,63),fill=(0,163,97))
        self.assertEqual(vc.idle_search_field(active,self.frame)[0].tobytes(), vc.search_area(idle,self.frame).tobytes())
        self.assertTrue(vc.idle_search_field(active,self.frame)[1])
        ImageDraw.Draw(active).rectangle((141,51,142,62),fill='white')
        self.assertIsNone(vc.idle_search_field(active,self.frame)[0])

    def test_unfocused_search_cannot_type(self):
        self.app.capture=Mock(return_value=self.clear)
        self.app.post=Mock()
        with patch.object(vc,'detect_frame',return_value=self.frame):
            with self.assertRaises(vc.WrongConversation):
                vc.search_target(self.app,self.frame,self.clear)
        self.app.post.assert_not_called()

    def test_full_directwrite_name_only(self):
        for name in ['远山微霜','夏日冰雪','Orbit星空']:
            mask=vc._name_mask(name,14)
            title=Image.new('RGB',mask.size,'#232325')
            title.paste((222,222,222),(0,0,*mask.size),mask)
            self.assertTrue(vc.glyph_match(title,name,1))
            self.assertFalse(vc.glyph_match(title,name[:-1],1))
            self.assertFalse(vc.glyph_match(title,name[:-1]+'云',1))
            self.assertFalse(vc.glyph_match(title,name+'云',1))
            if not name.startswith('Orbit'):
                with patch.object(vc,'lines',return_value=[(name[:-1],4)]):
                    self.assertFalse(vc.label_matches(title,name[:-1],1))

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

    def idle_view(self):
        image = self.clear.copy()
        d = ImageDraw.Draw(image)
        d.rectangle((0,0,299,514), fill='#181818')
        d.ellipse((584,224,658,286), fill='#303030')
        return image

    def test_idle_selection_requires_permission_and_match(self):
        image = self.idle_view()
        self.app.frame = None
        self.app.capture = Mock(return_value=image)
        self.app.inspect = Mock(side_effect=[vc.VisualUnavailable(),vc.VisualUnavailable(),self.clear])
        with self.assertRaises(vc.VisualUnavailable):
            self.app.verify_connection(False)
        self.app.click.assert_not_called()
        with patch.object(vc, 'visible_session', return_value=(123,128)):
            self.app.verify_connection(True)
        self.app.click.assert_called_once_with((123,128))
        self.assertEqual(self.app.inspect.call_count,3)

    def test_idle_unknown_or_changed_rows_block_click(self):
        image = self.idle_view()
        self.app.frame = None
        changed = image.copy()
        changed.putpixel((127,128),(199,199,199))
        self.app.capture = Mock(side_effect=[image,image,changed])
        self.app.inspect = Mock(side_effect=vc.VisualUnavailable())
        with patch.object(vc, 'visible_session', side_effect=[None,(123,128)]):
            for _ in range(2):
                with self.assertRaises(vc.WrongConversation):
                    self.app.verify_connection(True)
        self.app.click.assert_not_called()
        image.putpixel((441,390),(255,255,255))
        self.assertIsNone(vc.idle_sidebar(image,1))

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

    def test_late_draft_after_focus_stops_before_typing(self):
        self.app.inspect = Mock(side_effect=[self.clear, self.typed])
        self.app.post = Mock()
        with self.assertRaises(vc.VisualUnavailable):
            self.app.prepare('demo', initial=self.clear)
        self.app.post.assert_not_called()
        self.app.click.assert_called_once_with(self.frame.input_point)

    def test_focused_caret_only_allows_fast_path_after_empty_check(self):
        focus = self.clear.copy()
        ImageDraw.Draw(focus).rectangle((314, 380, 315, 397), fill=(0,163,97))
        self.app.inspect = Mock(side_effect=[focus, self.typed])
        self.app.post = Mock()
        with patch.object(vc, 'matches_text', return_value=True):
            self.assertIs(self.app.prepare('demo', initial=self.clear), self.typed)
        self.assertEqual(self.app.post.call_count, 4)
        self.app.click.assert_called_once_with(self.frame.input_point)

    def test_occupied_draft_is_preserved(self):
        self.app.inspect = Mock(return_value=self.typed)
        with self.assertRaises(vc.VisualUnavailable):
            self.app.prepare('demo')
        self.app.click.assert_not_called()

    def test_numeric_existing_draft_must_match_and_fit(self):
        image=self.clear.copy()
        d=ImageDraw.Draw(image)
        d.text((316,380),'6767676767',fill='white',font=ImageFont.truetype('msyh.ttc',14))
        d.rectangle((874,469,922,496),fill='green')
        self.assertTrue(self.app.existing_text(image,'6767676767'))
        self.assertIsNone(self.app.existing_text(image,'676767676'))
        self.assertIsNone(self.app.existing_text(image,'67676 76767'))
        d.text((316,410),'second line',fill='white')
        self.assertIsNone(self.app.existing_text(image,'6767676767'))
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


class ConversationAndAttachmentTests(unittest.TestCase):
    def test_repeated_short_draft_with_solid_caret(self):
        image = Image.new('RGB', (550,90), '#1e1e1f')
        draw = ImageDraw.Draw(image)
        draw.text((10,17),'对对对',fill='#eeeeee',font=ImageFont.truetype('msyh.ttc',14),anchor='lm')
        before = image.copy()
        draw.rectangle((53,5,54,24),fill='#00a361')
        clean = vc.without_caret(image,1)
        self.assertEqual(clean.tobytes(),before.tobytes())
        self.assertTrue(vc.reads_message(clean, '对对对',1))
        self.assertFalse(vc.reads_message(clean, '对对',1))
        draw.rectangle((53,5,54,24),fill='white')
        self.assertEqual(vc.without_caret(image,1).tobytes(),image.tobytes())

    def test_both_real_header_layouts_survive_splitter_and_scaling(self):
        for scale in (1,1.25,1.5):
            px=lambda n:round(n*scale)
            f=vc.Frame(px(306),px(494),px(868),px(627),scale)
            for name,icons in [('文件传输助手',[(44,18,16),(25,6,5)]),
                               ('星小雨',[(22,16,4),(58,18,16),(89,6,5),(108,18,16)])]:
                im=Image.new('RGB',(px(880),px(640)),'#1e1e1f')
                draw=ImageDraw.Draw(im)
                draw.rectangle((px(290),0,px(299),px(80)),fill='#3b3b3d')
                draw.text((px(316),px(54)),name,font=ImageFont.truetype('msyh.ttc',px(14)),fill='white',anchor='lm')
                for center,w,h in icons:
                    x=f.right-px(center)-px(w/2)
                    y=px(55)-px(h/2)
                    draw.rectangle((x,y,x+px(w)-1,y+px(h)-1),fill='#cccccc')
                vc.verify_title(im,f,name)
                with self.assertRaises(vc.WrongConversation):
                    vc.verify_title(im,f,name[:-1])
                draw.rectangle((px(455),px(50),px(460),px(58)),fill='white')
                with self.assertRaises(vc.WrongConversation):
                    vc.verify_title(im,f,name)

    def test_reorder_prevents_selection(self):
        c=vc.CanvasComposer(1,'示例',lambda:None)
        c.click=Mock()
        f=vc.Frame(306,494,868,627,1)
        im=Image.new('RGB',(880,640),'#1e1e1f')
        ImageDraw.Draw(im).rectangle((315,45,345,58),fill='white')
        changed=im.copy()
        ImageDraw.Draw(changed).rectangle((118,150,165,165),fill='white')
        c.capture=Mock(side_effect=[im,changed])
        with patch.object(vc,'detect_frame',return_value=f), patch.object(vc,'matches_text',return_value=True), patch.object(vc,'visible_session',return_value=(123,155)):
            with self.assertRaises(vc.WrongConversation):
                c.switch_session()
        c.click.assert_not_called()

    def test_attachment_can_grow_vertically_only(self):
        import attachments as a
        before=vc.Frame(306,494,868,627,1)
        for f in [vc.Frame(306,448,868,627,1),vc.Frame(305,448,868,627,1)]:
            with patch.object(vc,'detect_frame',return_value=f):
                if f.left==before.left:
                    self.assertEqual(a.attachment_frame(None,before),f)
                else:
                    with self.assertRaises(vc.VisualUnavailable):
                        a.attachment_frame(None,before)


if __name__ == '__main__':
    unittest.main()

