"""Windows Weixin 4.2 fallback for a visible chat rendered as a single Qt canvas.

Only a verified current or uniquely visible conversation can be used. No desktop capture, clipboard,
global input, logging of recognized text or retrying a submission.
"""
from __future__ import annotations

import asyncio
import ctypes
import struct
from uuid import UUID
from ctypes import wintypes
from dataclasses import dataclass
from functools import lru_cache
import re
import time

from PIL import Image, ImageGrab, ImageOps, ImageChops, ImageFont, ImageDraw

user32 = ctypes.WinDLL('user32', use_last_error=True)
user32.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)
user32.GetDpiForWindow.argtypes = (wintypes.HWND,)
user32.GetClientRect.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.RECT))


class VisualUnavailable(ValueError):
    pass


class WrongConversation(VisualUnavailable):
    pass


class PendingSubmission(VisualUnavailable):
    pass


@lru_cache(maxsize=2)
def recognition_engine(language='zh-Hans-CN'):
    from winrt.windows.globalization import Language
    from winrt.windows.media.ocr import OcrEngine
    engine = OcrEngine.try_create_from_language(Language(language))
    if engine is None:
        raise VisualUnavailable('需要 Windows 中文文字识别组件才能核对微信窗口。')
    return engine


async def recognize(image, language='zh-Hans-CN', words=False, positions=False):
    from winrt.windows.graphics.imaging import SoftwareBitmap, BitmapPixelFormat, BitmapAlphaMode
    from winrt.windows.storage.streams import DataWriter
    stream = DataWriter()
    stream.write_bytes(image.tobytes('raw', 'BGRX'))
    bitmap = SoftwareBitmap.create_copy_from_buffer(
        stream.detach_buffer(), BitmapPixelFormat.BGRA8, image.width, image.height,
        BitmapAlphaMode.IGNORE,
    )
    try:
        result = await recognition_engine(language).recognize_async(bitmap)
        if positions:
            return [(line.text.replace(' ', ''), line.words[0].bounding_rect.x / 2,
                     (line.words[0].bounding_rect.y + line.words[0].bounding_rect.height / 2) / 2)
                    for line in result.lines if line.words]
        if words:
            return [[(word.text, word.bounding_rect.x, word.bounding_rect.width)
                     for word in line.words] for line in result.lines]
        return [(line.text.replace(' ', ''), line.words[0].bounding_rect.x)
                for line in result.lines if line.words]
    finally:
        bitmap.close()
        stream.close()


def lines(image, factor, language='zh-Hans-CN'):
    factor = min(factor, 3800 / image.width, 3800 / image.height)
    size = tuple(round(n * factor) for n in image.size)
    scaled = image.resize(size, Image.Resampling.LANCZOS)
    return [(text, x / factor) for text, x in asyncio.run(recognize(scaled, language))]


def matches_text(image, expected, scale):
    # WinRT needs a wider run to recognize one- and two-character labels.
    short = len(expected) < 4
    if short:
        image = repeat_label(image)
        expected *= 4
    # White lettering on the active green button has low luminance
    # contrast. Keep the entire sample, including every repeated glyph.
    for zoom in (2, 3, 4):
        if ''.join(t for t, _ in lines(image, zoom / scale)) == expected:
            return True
    if short and image.width < round(500 * scale):
        contrast = ImageOps.autocontrast(image.convert('L')).convert('RGB')
        for zoom in (2, 2.5, 3):
            if ''.join(t for t, _ in lines(contrast, zoom / scale)) == expected:
                return True
    return False


@lru_cache(maxsize=8)
def _message_font(px):
    import os
    return ImageFont.truetype(os.path.join(os.environ['WINDIR'], 'Fonts', 'msyh.ttc'), px)


def _outlined_mask(text, px):
    font = _message_font(px)
    left, top, right, bottom = font.getbbox(text)
    mask = Image.new('L', (right - left + 4, bottom - top + 4))
    ImageDraw.Draw(mask).text((2-left, 2-top), text, font=font, fill=255)
    return mask


def matches_rendered_text(image, expected, scale, bounds):
    """Short runs are often lost by OCR. Compare every pixel of the full run
    against the same typeface, allowing only small antialiasing differences.
    This never evaluates a recipient and never crops to a predicted length.
    """
    if (not bounds or not .9 <= scale <= 2.5 or not 1 <= len(expected) <= 74
            or expected.strip() != expected
            or not re.fullmatch(r'[ -~\u4e00-\u9fff，。！？：；、“”‘’（）《》【】…]+', expected)):
        return False
    x, y, r, b = bounds
    if (not x or not y or r >= image.width or b >= image.height
            or b-y > round(24*scale) or r-x > round(1400*scale)):
        return False
    sample = image.crop(bounds)
    diff = ImageChops.difference(sample, Image.new('RGB', sample.size, image.getpixel((0, 0)))).convert('L')
    if diff.getextrema()[1] < 50:
        return False
    actual = ImageOps.autocontrast(diff)
    colored = ImageChops.difference(image, Image.new('RGB', image.size, image.getpixel((0,0))))
    colored = colored.crop(colored.getbbox())
    for px in (round(14 * scale), round(15 * scale), round(16 * scale)):
        try:
            reference = _draw_mask(expected, px, cleartype=True)
            if reference.getbbox():
                reference = reference.crop(reference.getbbox())
                if reference.size == colored.size:
                    # Require every foreground subpixel to agree. Background
                    # and foreground colors can change the edge gamma.
                    levels = [0] + [255]*255
                    if (reference.point(levels*3).tobytes() == colored.point(levels*3).tobytes()
                            and max(ImageChops.difference(reference, ImageOps.autocontrast(colored)).tobytes()) <= 36):
                        return True
        except (OSError, AttributeError, ValueError):
            pass
        for draw in (_draw_mask, _outlined_mask):
            try:
                model = draw(expected, px)
            except (OSError, AttributeError, KeyError, ImportError, ValueError):
                continue
            if model is None:
                continue
            # At different foreground contrasts the faint fringe can round
            # down to the background. Never trim the actual captured pixels.
            for edge in (10, 15, 8):
                box = model.point(lambda v: 255 if v > edge else 0).getbbox()
                if not box or (box[2]-box[0], box[3]-box[1]) != sample.size:
                    continue
                delta = ImageChops.difference(actual, ImageOps.autocontrast(model.crop(box)))
                if delta.getextrema()[1] <= 20 and sum(delta.tobytes()) <= 3 * sample.width * sample.height:
                    return True
                break
    return False


def reads_message(image, expected, scale):
    compact = expected.replace(' ', '')
    if not compact:
        return False
    # Very short messages may occupy only a few pixels on a wide editor
    # or touch the margins of a tiny bubble. Give the *entire* ink run
    # the same padding in both cases, without deleting any glyphs.
    bounds = ink(image)
    if not bounds:
        return False
    if matches_rendered_text(image, expected, scale, bounds):
        return True
    if len(compact) < 4:
        padded = ImageOps.expand(image.crop(bounds), border=round(14 * scale),
                                 fill=image.getpixel((0, 0)))
        if matches_text(padded, compact, scale):
            return True
    if matches_text(image, compact, scale):
        return True
    margin = round(10 * scale)
    image = image.crop((max(0, bounds[0] - margin), max(0, bounds[1] - margin),
                        min(image.width, bounds[2] + margin), min(image.height, bounds[3] + margin)))
    if matches_text(image, compact, scale):
        return True
    # The Chinese recognizer sometimes joins adjacent Latin glyphs. Recognize
    # a trailing Latin run independently without fuzzy matching any characters.
    suffix = re.search(r'[A-Za-z0-9]+$', compact)
    if suffix is None:
        return False
    prefix = compact[:suffix.start()]
    latin = suffix.group()
    sample = image
    if prefix:
        factor = min(2 / scale, 3800 / max(image.size))
        scaled = image.resize(tuple(round(n * factor) for n in image.size), Image.Resampling.LANCZOS)
        rows = asyncio.run(recognize(scaled, words=True))
        if len(rows) != 1:
            return False
        text = ''
        for word, start, width in rows[0]:
            text += word
            if text == prefix:
                sample = image.crop((round((start + width) / factor), 0, image.width, image.height))
                break
        else:
            return False
    bounds = ink(sample)
    if not bounds:
        return False
    margin = round(10 * scale)
    sample = sample.crop((max(0, bounds[0] - margin), max(0, bounds[1] - margin),
                          min(sample.width, bounds[2] + margin), min(sample.height, bounds[3] + margin)))
    if len(latin) < 4:
        sample = repeat_label(sample)
        latin *= 4
    for zoom in (2, 3, 1.5):
        if ''.join(t for t, _ in lines(sample, zoom / scale, 'en-GB')) == latin:
            return True
    return False


def repeat_label(image):
    strip = Image.new('RGB', (image.width * 4 + 40, image.height + 36), image.getpixel((1, 1)))
    for index in range(4):
        strip.paste(image, (20 + index * image.width, 18))
    return strip


@dataclass(frozen=True)
class Frame:
    left: int
    top: int
    right: int
    bottom: int
    scale: float

    def px(self, value):
        return round(value * self.scale)

    @property
    def send_point(self):
        return self.right - self.px(35), self.bottom - self.px(20)

    @property
    def input_point(self):
        return self.left + self.px(34), self.top + self.px(21)

    def title(self, image):
        return image.crop((self.left - self.px(10), self.px(32),
                           self.right, self.px(77)))

    def draft(self, image):
        return image.crop((self.left + self.px(6), self.top + self.px(4),
                           self.right - self.px(6), self.bottom - self.px(39)))

    def button(self, image):
        x, y = self.send_point
        return image.crop((x - self.px(20), y - self.px(12),
                           x + self.px(20), y + self.px(11)))


def detect_frame(image, scale):
    """Locate the horizontal borders of the rounded chat input, in client pixels."""
    w, h = image.size
    px = lambda value: round(value * scale)
    if w < px(560) or h < px(340) or w * h > 16000000:
        raise VisualUnavailable('请展开微信主窗口并打开目标会话。')
    gray = image.convert('L')
    pixels = gray.load()
    sample = w - px(106)

    def border(y):
        reference = pixels[sample, y]
        if abs(pixels[sample, y - px(3)] - reference) < 5:
            return None
        if abs(pixels[sample, y + px(3)] - reference) < 5:
            return None
        left = right = sample
        while right < w - 1 and abs(pixels[right + 1, y] - reference) <= 2:
            right += 1
        if not px(13) <= w - right <= px(34):
            return None
        while left > 0 and abs(pixels[left - 1, y] - reference) <= 2:
            left -= 1
        if left < px(58) or right - left < px(245):
            return None
        return left, right

    for bottom in range(h - px(9), h - px(24), -1):
        lower = border(bottom)
        if not lower:
            continue
        for top in range(bottom - px(78), max(px(95), h // 6), -1):
            upper = border(top)
            if not upper or max(abs(a - b) for a, b in zip(upper, lower)) > px(4):
                continue
            inset = px(9)
            left, right = upper[0] - inset, upper[1] + inset
            return Frame(left, top, right, bottom, scale)
    raise VisualUnavailable('未识别到微信输入区。请在微信主窗口打开目标聊天。')


def ink(image):
    # Text, attachments and quotes all count as occupied. Ignore only a
    # single narrow insertion caret on an otherwise flat input surface.
    reference = Image.new('RGB', image.size, image.getpixel((0, 0)))
    diff = ImageChops.difference(image, reference).convert('L')
    return diff.point(lambda v: 255 if v > 8 else 0).getbbox()


def without_caret(image, scale):
    """Exclude only Weixin's solid green trailing insertion bar, never dark glyphs."""
    box = ink(image)
    if not box:
        return image
    x, top, end, bottom = box
    r, g, b = image.split()
    green = ImageChops.darker(ImageChops.subtract(g, r), ImageChops.subtract(g, b))
    # The caret can touch the final glyph or be taller than an attachment.
    start = max(x, end - round(4 * scale))
    mask = green.crop((start, top, end, bottom)).point(lambda p: 255 if p > 42 else 0)
    bar = mask.getbbox()
    if not bar:
        return image
    l, t, right, base = bar
    if (start + right != end or right - l > round(3 * scale)
            or not round(14 * scale) <= base - t <= round(76 * scale)
            or mask.crop(bar).getextrema()[0] != 255):
        return image
    rect = (start+l, top+t, end, top+base)
    red, green_value, blue = image.getpixel(rect[:2])
    if not (red <= 20 and 145 <= green_value <= 205 and 80 <= blue <= 130):
        return image
    if any(lo != hi for lo, hi in image.crop(rect).getextrema()):
        return image
    result = image.copy()
    result.paste(image.getpixel((0, 0)), rect)
    return result


def empty(image, scale):
    bounds = ink(image)
    return not bounds or (bounds[2] - bounds[0] <= max(1, round(scale))
                         and bounds[3] - bounds[1] <= round(23 * scale)
                         and bounds[0] < round(12 * scale))


def enabled(button):
    # Test a patch inside the button and outside its label.
    red, green, blue = button.getpixel((round(button.width * .06), button.height // 2))
    return green > red + 35 and green > blue + 18



@lru_cache(maxsize=8)
def _name_mask(name, px):
    return _draw_mask(name, px)


def _draw_mask(name, px, *, cleartype=False):
    # Render into a private bitmap. The name-only cache above is never used
    # for message bodies, and the bitmap never touches the file system.
    w,h=(len(name)+2)*px,3*px
    face,mode,meas='Microsoft YaHei UI',2,0
    H,I,F=ctypes.c_void_p,ctypes.c_int,ctypes.c_float
    def method(obj,idx,r,*ts):
        addr=ctypes.cast(obj,ctypes.POINTER(ctypes.POINTER(H)))[0][idx]
        fn=ctypes.WINFUNCTYPE(r,H,*ts)(addr)
        return lambda *args:fn(obj,*args)
    def hr(x):
        if x<0:raise OSError(hex(x&0xffffffff))
    g=ctypes.WinDLL("gdi32")
    def fn(n,r,*args):
        f=getattr(g,n)
        f.argtypes=args
        f.restype=r
        return f
    dc=fn("CreateCompatibleDC",H,H)(None)
    bits=H()
    bmp=fn("CreateDIBSection",H,H,H,I,H,H,I)(dc,struct.pack('<IiiHHIIiiII',40,w,-h,1,32,0,0,0,0,0,0),0,ctypes.byref(bits),None,0)
    factory,write,target,brush,fmt=[H() for _ in range(5)]
    d2d,dw=ctypes.WinDLL('d2d1'),ctypes.WinDLL('dwrite')
    try:
        if not (dc and bmp and bits):raise OSError()
        fn("SelectObject",H,H,H)(dc,bmp)
        if cleartype:
            # Older Qt builds use GDI rather than DirectWrite. Match RGB
            # coverage including subpixels instead of dropping fine strokes.
            font = fn("CreateFontW", H, *[I]*13, ctypes.c_wchar_p)(
                -px, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, face)
            if not font:
                raise OSError()
            select = fn("SelectObject", H, H, H)
            previous = select(dc, font)
            try:
                if not previous:
                    raise OSError()
                fn("SetTextColor", I, H, I)(dc, 0xffffff)
                fn("SetBkColor", I, H, I)(dc, 0)
                out = fn("TextOutW", I, H, I, I, ctypes.c_wchar_p, I)
                if not out(dc, px//2, px//2, name, len(name)):
                    raise OSError()
                fn("GdiFlush", I)()
                return Image.frombytes('RGB', (w,h), ctypes.string_at(bits,w*h*4), 'raw', 'BGRX')
            finally:
                if previous:
                    select(dc, previous)
                fn("DeleteObject", I, H)(font)
        hr(d2d.D2D1CreateFactory(0,UUID("06152247-6f50-465a-9245-118bfd3b6007").bytes_le,None,ctypes.byref(factory)))
        hr(dw.DWriteCreateFactory(0,UUID("b859ee5a-d838-4b5b-a2e8-1adc7d93db48").bytes_le,ctypes.byref(write)))
        hr(method(factory,16,I,H,H)(struct.pack('<IIIffII',1,87,3,96.,96.,0,0),ctypes.byref(target)))
        hr(method(target,57,I,H,H)(dc,struct.pack('<4i',0,0,w,h)))
        hr(method(target,8,I,H,H,H)(struct.pack('<4f',1,1,1,1),None,ctypes.byref(brush)))
        hr(method(write,15,I,ctypes.c_wchar_p,H,I,I,I,F,ctypes.c_wchar_p,H)(face,None,400,0,5,px,'zh-cn',ctypes.byref(fmt)))
        method(target,34,None,I)(mode)
        method(target,48,None)()
        method(target,47,None,H)(struct.pack('<4f',0,0,0,1))
        method(target,27,None,ctypes.c_wchar_p,I,H,H,H,I,I)(name,len(name),fmt,struct.pack('<4f',1,1,w,h),brush,0,meas)
        hr(method(target,49,I,H,H)(None,None))
        return Image.frombytes('RGB',(w,h),ctypes.string_at(bits,w*h*4),'raw','BGRX').convert('L')
    finally:
        for obj in (fmt,brush,target,write,factory):
            if obj:method(obj,2,I)()
        fn("DeleteDC",I,H)(dc)
        if bmp:fn("DeleteObject",I,H)(bmp)
def glyph_match(label, name, scale):
    """Match complete CJK runs on Qt. Never match a partial OCR prefix."""
    if (not re.fullmatch(r'[A-Za-z0-9 \u4e00-\u9fff]{2,36}',name)
            or name.strip() != name or '  ' in name
            or not re.search(r'[\u4e00-\u9fff]',name)
            or not .9 <= scale <= 2.5):
        return False
    try:
        mask = _name_mask(name, round(14 * scale))
    except (OSError, AttributeError, ValueError):
        return False
    background = Image.new('RGB',label.size,label.getpixel((0,0)))
    raster = ImageChops.difference(label,background).convert('L')
    # Match all columns, including every suffix, across dark / selected rows.
    gate = [0 if x < 10 else 255 for x in range(256)]
    a,b = (im.point(gate).getbbox() for im in (raster, mask))
    if not a or not b or a[0]<=0 or a[1]<=0 or a[2]>=label.width or a[3]>=label.height:
        return False
    actual,expected = raster.crop(a),mask.crop(b)
    if actual.size != expected.size:
        return False
    delta = ImageChops.difference(ImageOps.autocontrast(actual),ImageOps.autocontrast(expected))
    han = all('\u4e00' <= c <= '\u9fff' for c in name)
    return (delta.getextrema()[1] <= (30 if han else 85)
            and sum(delta.tobytes()) <= (4 if han else 9)*delta.width*delta.height)


def extra_han_columns(bounds, name, scale):
    # WinRT can silently drop a complex final character, even on repeated reads.
    return (re.fullmatch(r'[\u4e00-\u9fff]+', name)
            and bounds[2] - bounds[0] > round((len(name)*14 + 7)*scale))


def label_matches(title, name, scale):
    # Always include the complete run of ink. Never trim a detected suffix to
    # the expected name length or accept a substring of the OCR result.
    bounds = ink(title)
    if not bounds:
        return False
    x, y, right, bottom = bounds
    if (x <= 0 or y <= 0 or right >= title.width or bottom >= title.height
            or not 4 * scale <= bottom - y <= 26 * scale):
        return False
    if extra_han_columns(bounds, name, scale):
        return False
    if glyph_match(title, name, scale):
        return True
    if ' ' in name:
        # OCR discards whitespace. Only a complete rendered label can qualify.
        return False
    cropped = title.crop(bounds)
    padded = ImageOps.expand(cropped, border=round(10 * scale), fill=title.getpixel((0, 0)))
    # A sparse title bar can make WinRT lose the first glyph. Keep the
    # entire label, giving short nicknames enough context on either side.
    for zoom in (3, 2, 4):
        found = lines(padded, zoom / scale)
        if len(found) == 1 and found[0][0] == name:
            return True
    if len(name) < 4:
        strip = repeat_label(padded)
        for zoom in (2, 3):
            found = lines(strip, zoom / scale)
            if ''.join(t for t, _ in found) == name * 4:
                return True
    return False


def title_lane(header, scale):
    """Return the complete text lane, independent of the expected name.

    Weixin 4.2 may paint the splitter into the first few columns. Its chat
    actions extend past the old right inset, particularly in 1:1 chats.
    Never use a character count or the requested name to choose a crop.
    """
    px = lambda n: round(n * scale)
    w, h = header.size
    if w < px(150) or h < px(30):
        raise WrongConversation('微信标题栏未完整显示，请展开微信后重试。')
    bg = Image.new('RGB', header.size, header.getpixel((px(12), 0)))
    mask = ImageChops.difference(header, bg).convert('L').point(lambda v: 255 if v > 8 else 0)
    left = 0
    # Only full-height columns touching the very edge can be a splitter.
    while left < px(7) and mask.crop((left, 0, left+1, h)).getextrema()[0] == 255:
        left += 1
    if mask.crop((left, 0, left+1, h)).getbbox():
        raise WrongConversation('微信标题左侧未完整显示，请展开微信后重试。')

    def icon(center, width, height, tolerance=3):
        # Match whole right-anchored control slots in logical pixels.
        radius = px(width / 2 + tolerance + 1)
        cx = w - px(center)
        slot = mask.crop((cx - radius, 0, cx + radius, h))
        box = slot.getbbox()
        if not box:
            return False
        x, y, r, b = box
        return (0 < x and r < slot.width and abs((x+r)/2 - radius) <= px(3)
                and abs((y+b-h)/2) <= px(3)
                and abs(r-x - px(width)) <= px(tolerance)
                and abs(b-y - px(height)) <= px(tolerance))

    # Accept only a known cluster anchored by the three-dot menu. A plain
    # title bar (no actions) stays intact, as does any unrecognised suffix.
    right = w
    # File Transfer Assistant and other utility chats have a compact
    # two-control toolbar instead of a call button and three-dot menu.
    if icon(44, 18, 16) and icon(25, 6, 5, 2):
        right = w - px(60)
    elif icon(22, 16, 4, 2):
        right = w - px(36)
        if icon(58, 18, 16):
            right = w - px(74)
            if icon(89, 6, 5, 2) and icon(108, 18, 16):
                right = w - px(124)
    if right != w and mask.crop((right-px(5), 0, right+px(2), h)).getbbox():
        raise WrongConversation('微信聊天标题紧邻操作按钮，无法核对全名。')
    lane = header.crop((left, 0, right, h))
    # Reject separate, unrecognised runs (icons, detached counts, overlays).
    # Windows OCR can silently omit a second short run, leaving a false match.
    bounds = mask.crop((left, 0, right, h)).getbbox()
    if bounds:
        x, y, r, b = bounds
        if left+x >= px(34) or left+r >= w-px(78) or not x or r >= lane.width:
            raise WrongConversation('暂时读不到完整的微信聊天标题，请展开目标聊天后重新核对。')
        columns = mask.crop((left+x, y, left+r, b)).getprojection()[0]
        if bytes(px(13)) in bytes(columns):
            raise WrongConversation('微信标题中还有其他标记，无法核对完整的收件人。')
    return lane


def valid_recipient_name(name):
    # A single internal space is allowed only for names that can be compared
    # to a full glyph mask. Never strip spaces to obtain an identity match.
    if not name or re.search(r'…|\.\.\.', name):
        return False
    if not re.search(r'\s', name):
        return True
    return (name.strip() == name and '  ' not in name
            and bool(re.fullmatch(r'[A-Za-z0-9 \u4e00-\u9fff]{3,36}', name))
            and bool(re.search(r'[\u4e00-\u9fff]', name)))


def verify_title(image, frame, name):
    if not valid_recipient_name(name):
        raise WrongConversation('无法完整核对会话名称，请在微信确认收件人。')
    title = title_lane(frame.title(image), frame.scale)
    bounds = ink(title)
    if (not bounds or not 0 < bounds[0] < frame.px(34)
            or bounds[1] <= 0 or bounds[2] >= title.width or bounds[3] >= title.height
            or not frame.px(4) <= bounds[3] - bounds[1] <= frame.px(26)):
        raise WrongConversation('暂时读不到微信聊天标题，请展开目标聊天后重新核对。')
    if extra_han_columns(bounds, name, frame.scale):
        raise WrongConversation("微信会话标题比目标名称更长，未发送。")
    if glyph_match(title, name, frame.scale):
        return
    if ' ' in name:
        raise WrongConversation('未核对到包含空格的完整备注，请在微信核对目标聊天。')
    # Keep the existing full-width read for long titles. Full-name equality
    # remains mandatory at every size, including after the draft is written.
    full = lines(title, 2 / frame.scale)
    if len(full) == 1 and full[0][0] == name and full[0][1] < frame.px(34):
        return
    if label_matches(title, name, frame.scale):
        return
    for zoom in (3, 4):
        found = lines(title, zoom / frame.scale)
        if len(found) == 1 and found[0][0] == name and found[0][1] < frame.px(34):
            return
    if len(full) == 1 and full[0][0]:
        raise WrongConversation('当前微信标题与收件人不一致。请打开目标聊天后重新核对。')
    raise WrongConversation('微信聊天标题未能完整识别。请展开目标聊天后重新核对。')


def session_rows(image, frame):
    """Find fully visible Weixin 4.2 list rows. Ignore previews and the search box."""
    px = frame.px
    edge = frame.left - px(12)
    if not px(213) <= edge <= image.width - px(245):
        return
    # A pinned section or partial scroll changes the row origin. Locate
    # the 36px avatar independently of unread badges on its upper right.
    strip = image.crop((px(83), 0, px(97), image.height))
    margin = image.crop((px(66), 0, px(67), image.height)).resize(strip.size)
    mask = ImageChops.difference(strip, margin).convert('L').point(lambda v: 255 if v > 8 else 0)
    for match in re.finditer(b'\x01+', bytes(mask.getprojection()[1])):
        top, bottom = match.span()
        if (top < px(92) or bottom > image.height - px(8)
                or not px(34) <= bottom - top <= px(38)):
            continue
        line = image.crop((px(112), top - px(3), edge - px(3), top + px(18)))
        bg = Image.new('RGB', line.size, line.getpixel((0, 0)))
        marks = ImageChops.difference(line, bg).convert('L').point(lambda v: 255 if v > 8 else 0)
        # Only split off a detached, right-aligned timestamp. Never use the
        # requested name length as a crop, nor match a truncated prefix.
        cols = bytes(marks.getprojection()[0])
        gap = cols.find(bytes(px(14)))
        if gap >= 0:
            tail = marks.crop((gap, 0, marks.width, marks.height)).getbbox()
            if tail and (gap + tail[0] < line.width - px(76)
                         or gap + tail[2] < line.width - px(9)):
                continue
            line = line.crop((0, 0, gap + px(5), line.height))
        bounds = ink(line)
        if bounds and px(3) <= bounds[0] <= px(11) and bounds[2] < line.width - px(1):
            yield (px(123), top + px(9)), line


def visible_session(image, frame, name):
    if not valid_recipient_name(name):
        raise WrongConversation('无法完整核对会话名称，请在微信确认收件人。')
    def plausible(label):
        # A full-size Chinese name cannot fit inside a much shorter run.
        # Do not discard narrower Latin text or change the verification crop.
        if re.fullmatch(r'[\u4e00-\u9fff]+', name):
            bounds = ink(label)
            if not bounds or bounds[2]-bounds[0] < frame.px(12*(len(name)-1)):
                return False
        return label_matches(label, name, frame.scale)
    found = [point for point, label in session_rows(image, frame) if plausible(label)]
    if not found:
        return None
    if len(found) != 1:
        raise WrongConversation('微信列表有多个同名会话，请设置唯一备注。')
    return found[0]


def idle_sidebar(image, scale):
    """Accept only the split view with a blank pane and centered idle watermark.
    The returned frame is for locating list rows only, never for input.
    """
    px = lambda n: round(n * scale)
    w, h = image.size
    if w < px(560) or h < px(370) or w*h > 16000000:
        return None
    gray = image.convert('L')
    # Uniform gutter from the right to the sidebar separator, above and
    # below the watermark. Reject error pages, menus and partially painted chats.
    ends = []
    for y in (px(55), h//4, h*3//4, h-px(35)):
        bg = gray.getpixel((w-px(30), y))
        for x in range(w-px(31), px(210), -1):
            if abs(gray.getpixel((x, y))-bg) > 3:
                ends.append(x)
                break
    if len(ends) != 4 or max(ends)-min(ends) > px(2):
        return None
    edge = max(ends)
    if not px(213) <= edge <= min(px(530), w-px(245)):
        return None
    panel = gray.crop((edge+px(6), px(40), w-px(6), h-px(8)))
    bg = panel.getpixel((0,0))
    mask = panel.point(lambda v: 255 if abs(v-bg)>3 else 0)
    bounds = mask.getbbox()
    if not bounds:
        return None
    x,y,r,b = bounds
    if (not px(40) <= r-x <= px(112) or not px(36) <= b-y <= px(105)
            or abs((x+r-panel.width)/2) > px(15) or abs((y+b+px(80)-h)/2) > px(28)):
        return None
    return Frame(edge+px(12), 0, 0, 0, scale)


class CanvasComposer:
    def __init__(self, hwnd, name, check_window):
        self.hwnd = hwnd
        self.name = name
        self.check_window = check_window
        self.scale = (user32.GetDpiForWindow(hwnd) or 96) / 96
        self.frame = None
        self.typed = False
        self.submission_started = False
        # A composer exists for one request only. Store just the last verified
        # heading and button, never a draft or the entire chat window.
        self._heading = self._button = None

    def capture(self):
        self.check_window()
        rect = wintypes.RECT()
        if not user32.GetClientRect(self.hwnd, ctypes.byref(rect)) or not rect.right or not rect.bottom:
            raise VisualUnavailable('微信窗口不可见，请恢复后重试。')
        image = ImageGrab.grab(window=self.hwnd)
        if image.size != (rect.right, rect.bottom):
            raise VisualUnavailable('微信窗口大小已变，请重新连接。')
        return image

    def verify_connection(self, allow_switch=False):
        # A restored or newly selected window can paint its previous title
        # for one frame. Re-read only on connection, never after typing.
        try:
            self.inspect()
        except WrongConversation:
            time.sleep(.14)
            try:
                self.inspect()
            except WrongConversation:
                if not allow_switch:
                    raise
                self.switch_session()
        except VisualUnavailable:
            if not allow_switch or self.frame is not None:
                raise
            time.sleep(.14)
            image = self.capture()
            sidebar = idle_sidebar(image, self.scale)
            if sidebar is None:
                # Window may have finished painting. Never switch on an
                # unrecognized screen or retry an action after input.
                self.inspect()
                return
            point = visible_session(image, sidebar, self.name)
            if point is None:
                raise WrongConversation('微信尚未打开聊天，列表中未找到唯一目标，请先打开目标会话。')
            current = self.capture()
            if (current.size != image.size or idle_sidebar(current, self.scale) != sidebar
                    or ImageChops.difference(image, current).getbbox()):
                raise WrongConversation('微信列表发生变化，未切换会话，请重新核对。')
            self.select_and_verify(point)

    def switch_session(self):
        image = self.capture()
        frame = detect_frame(image, self.scale)
        # Reject overlays, clipped headings, drafts and non-chat windows.
        if (not ink(title_lane(frame.title(image), self.scale))
                or not matches_text(frame.button(image), '发送', self.scale)):
            raise WrongConversation('暂时无法核对微信当前窗口，未切换会话。')
        if enabled(frame.button(image)) or ink(without_caret(frame.draft(image), self.scale)):
            raise VisualUnavailable('微信当前会话有草稿或输入状态不明，未切换会话。')
        point = visible_session(image, frame, self.name)
        searched = point is None
        if searched:
            point, image = search_target(self, frame, image)
        # OCR may outlive a list reorder. Do not click a stale row.
        current = self.capture()
        area = (frame.px(60), frame.px(79), frame.left - frame.px(12), image.height)
        if (detect_frame(current, self.scale) != frame
                or image.crop(area).tobytes() != current.crop(area).tobytes()
                or frame.title(image).tobytes() != frame.title(current).tobytes()
                or enabled(frame.button(current)) or ink(without_caret(frame.draft(current), self.scale))
                or (searched and not same_search_field(image, current, frame))):
            raise WrongConversation('微信会话列表或草稿发生变化，未切换会话，请重新核对。')
        self.select_and_verify(point)

    def select_and_verify(self, point):
        self.click(point)
        deadline = time.monotonic() + 1.6
        while True:
            time.sleep(.09)
            try:
                self.inspect()
                return
            except VisualUnavailable:
                if time.monotonic() >= deadline:
                    raise WrongConversation('切换后未能核对完整的微信收件人，未写入文字。')

    def inspect(self, check_button=True):
        image = self.capture()
        frame = detect_frame(image, self.scale)
        if self.frame and self.frame != frame:
            raise VisualUnavailable('微信输入区位置已改变，请重新核对草稿。')
        heading = (self.name, frame, frame.title(image).tobytes())
        if self._heading != heading:
            verify_title(image, frame, self.name)
            self._heading = heading
        if check_button:
            button = frame.button(image)
            proof = (frame, button.tobytes())
            if self._button != proof:
                if not matches_text(button, '发送', self.scale):
                    raise VisualUnavailable('微信发送按钮无法核实，草稿已保留。')
                self._button = proof
        self.frame = frame
        return image

    def post(self, msg, key, detail):
        self.check_window()
        if not user32.PostMessageW(self.hwnd, msg, key, detail):
            raise VisualUnavailable('微信窗口没有响应，请检查草稿。')

    def click(self, point):
        x, y = point
        pos = (y << 16) | x
        self.post(0x0200, 0, pos)  # WM_MOUSEMOVE
        self.post(0x0201, 1, pos)  # WM_LBUTTONDOWN
        self.post(0x0202, 0, pos)  # WM_LBUTTONUP

    def require_empty(self, image):
        # A Windows text caret can be 2+ physical pixels wide. Do not
        # classify thin glyphs as blank. Wait for an actual blank frame.
        deadline = time.monotonic() + .82
        while not enabled(self.frame.button(image)):
            bounds = ink(without_caret(self.frame.draft(image), self.scale))
            if not bounds:
                return
            left, top, right, bottom = bounds
            if (right - left > self.frame.px(3) or left >= self.frame.px(12)
                    or bottom - top > self.frame.px(23) or time.monotonic() >= deadline):
                break
            time.sleep(.07)
            image = self.inspect()
        if enabled(self.frame.button(image)):
            raise VisualUnavailable('微信输入框已有内容，请先核对草稿。原内容已保留。')
        raise VisualUnavailable('暂时看不清微信输入框，未写入内容。请展开微信并关闭输入区浮层。')

    def existing_text(self, image, text):
        # A visual match can only offer confirmation. Never infer consent
        # from a nonempty editor, remove whitespace or allow partial lines.
        if not text or len(text)>160 or any(ch.isspace() or not ch.isprintable() for ch in text):
            return None
        frame = self.frame
        draft = without_caret(frame.draft(image), self.scale)
        bounds = ink(draft)
        if not bounds or not enabled(frame.button(image)):
            return None
        x,y,r,b = bounds
        if (x > frame.px(20) or y > frame.px(24) or b-y > frame.px(26)
                or r >= draft.width-frame.px(6) or b >= draft.height-frame.px(3)):
            return None
        if not reads_message(draft, text, self.scale):
            return None
        # Include the layout, recipient and full draft pixels, excluding
        # only the known green insertion caret. Do not store an image.
        import hashlib
        signature = hashlib.sha256(repr(frame).encode())
        for area in (frame.title(image),draft,frame.button(image)):
            signature.update(area.tobytes())
        return signature.digest()

    def prepare(self, text, *, initial=None):
        if not text or len(text) > 160 or any(not ch.isprintable() or ord(ch) > 0xffff for ch in text):
            raise VisualUnavailable('当前微信兼容模式仅能核对 160 字以内的单行普通文字。')
        # The caller has just inspected this exact frame to reject existing
        # drafts. Re-read after focusing and again before pressing Send.
        image = initial if initial is not None else self.inspect()
        self.require_empty(image)
        self.click(self.frame.input_point)
        # Let Qt process the focus click. A recognized insertion caret on an
        # otherwise empty frame signals readiness. When the caret is hidden,
        # require a second fresh, verified empty frame before writing.
        time.sleep(.032)
        image = self.inspect()
        self.require_empty(image)
        draft = self.frame.draft(image)
        if without_caret(draft, self.scale) is draft:
            time.sleep(.018)
            self.require_empty(self.inspect())
        for ch in text:
            self.post(0x0102, ord(ch), 1)  # WM_CHAR, never a submit key
        self.typed = True
        deadline = time.monotonic() + 1.2
        delay = .014
        while True:
            time.sleep(delay)
            new = self.inspect(check_button=False)
            button = self.frame.button(new)
            if enabled(button):
                # Verify the enabled button on this frame. submit_verified
                # still requires matching draft, heading and a fresh capture.
                if not matches_text(button, '发送', self.scale):
                    raise VisualUnavailable('微信发送按钮无法核实，草稿已保留。')
                return new
            if time.monotonic() >= deadline:
                raise VisualUnavailable('微信发送按钮尚未启用，请检查草稿。')
            delay = min(.075, delay * 1.6)


    def submit_verified(self, text, *, verified_image=None):
        if self.submission_started:
            raise PendingSubmission('本次消息已经尝试提交，请先在微信核对。')
        image = verified_image if verified_image is not None else self.inspect()
        frame = self.frame
        if not enabled(frame.button(image)):
            raise VisualUnavailable('微信发送按钮尚未启用，请检查草稿。')
        if not reads_message(without_caret(frame.draft(image), self.scale), text, self.scale):
            # Qt may enable Send while the final WM_CHAR events are still
            # painting. Wait only for a caret blink or the suffix of a new
            # draft we just entered. Do not type again or click on a prefix.
            deadline = time.monotonic() + .8
            while time.monotonic() < deadline:
                time.sleep(.06)
                new = self.capture()
                if (detect_frame(new, self.scale) != frame
                        or frame.title(image).tobytes() != frame.title(new).tobytes()
                        or frame.button(image).tobytes() != frame.button(new).tobytes()):
                    raise VisualUnavailable('微信会话已变化，本次未发送。')
                diff = ImageChops.difference(frame.draft(image), frame.draft(new)).getbbox()
                if not diff:
                    continue
                small = diff[2] - diff[0] <= frame.px(3) and diff[3] - diff[1] <= frame.px(23)
                clean = without_caret(frame.draft(new), self.scale)
                if not small and not (self.typed and appended_run(
                        without_caret(frame.draft(image), self.scale), clean, frame)):
                    raise VisualUnavailable('微信草稿发生变化，未点击发送。')
                image = new
                if reads_message(clean, text, self.scale):
                    break
            else:
                raise VisualUnavailable('未能核实微信草稿内容，请在微信核对后再发送。')
        # OCR may take several frames. Recheck the exact heading, editor and
        # button immediately before the one permitted button press.
        deadline = time.monotonic() + .78
        while True:
            current = self.capture()
            if (detect_frame(current, self.scale) != frame
                    or frame.title(image).tobytes() != frame.title(current).tobytes()
                    or frame.button(image).tobytes() != frame.button(current).tobytes()):
                raise VisualUnavailable('微信会话或按钮已变化，本次未发送。')
            diff = ImageChops.difference(without_caret(frame.draft(image), self.scale),
                                         without_caret(frame.draft(current), self.scale)).getbbox()
            if not diff:
                break
            if (diff[2] - diff[0] > frame.px(3) or diff[3] - diff[1] > frame.px(23)
                    or time.monotonic() >= deadline):
                raise VisualUnavailable('微信文字已变化，本次未发送。')
            time.sleep(.06)
        try:
            self.submission_started = True
            self.click(frame.send_point)
            deadline = time.monotonic() + 4.5
            delay = .016
            while time.monotonic() < deadline:
                time.sleep(delay)
                delay = min(.12, delay * 1.8)
                latest = self.capture()
                try:
                    observed_frame = detect_frame(latest, self.scale)
                except VisualUnavailable:
                    # A pending repaint is not a reason to submit again. Only
                    # check later frames for a verified client acknowledgement.
                    continue
                if observed_frame != frame:
                    break
                if enabled(frame.button(latest)) or not empty(without_caret(frame.draft(latest), self.scale), self.scale):
                    continue
                verify_title(latest, frame, self.name)
                if self.has_new_message(current, latest, text):
                    return '已提交给微信客户端，已核对消息回显。'
        except Exception as error:
            raise PendingSubmission('微信发送结果待核对，请勿重复发送。') from error
        raise PendingSubmission('微信发送结果待核对，请勿重复发送。')

    def has_new_message(self, before, after, text):
        frame = self.frame
        crop = (frame.left + frame.px(12), max(frame.px(80), frame.top - frame.px(210)),
                frame.right - frame.px(35), frame.top - frame.px(3))
        old = before.crop(crop)
        now = after.crop(crop)
        if old.tobytes() == now.tobytes():
            return False
        bubble = outgoing_bubble(now, self.scale)
        if bubble is None:
            return False
        tile = now.crop(bubble)
        if bubble == outgoing_bubble(old, self.scale) and tile.tobytes() == old.crop(bubble).tobytes():
            # Consecutive identical messages may finish at the exact same
            # coordinates. Require an additional matching bubble immediately
            # above the old bottom one. Unrelated viewport changes do not count.
            def copies_above(image):
                count = 0
                top = bubble[1] - frame.px(6)
                while top > frame.px(24):
                    previous = outgoing_bubble(image.crop((0, 0, image.width, top)), self.scale)
                    if previous is None or previous[::2] != bubble[::2]:
                        break
                    prior = image.crop(previous)
                    if prior.size != tile.size or prior.tobytes() != tile.tobytes():
                        break
                    count += 1
                    top = previous[1] - frame.px(6)
                return count
            if copies_above(now) != copies_above(old) + 1:
                return False
        return reads_message(tile, text, self.scale)


def appended_run(before, after, frame):
    # A stable single-line prefix may only gain ink to its right. Replacing
    # an existing glyph, a second line or an erased prefix cannot qualify.
    old = ink(before)
    new = ink(after)
    if not new or new[0] > frame.px(20) or new[1] > frame.px(24) or new[3]-new[1] > frame.px(24):
        return False
    if not old:
        return True
    if new[0] != old[0] or new[2] <= old[2]:
        return False
    area = (0, 0, old[2], before.height)
    return before.crop(area).tobytes() == after.crop(area).tobytes()


def outgoing_bubble(image, scale):
    # A right-aligned green sent bubble in the current Windows client.
    r, g, b = image.split()
    mask = ImageChops.darker(ImageChops.subtract(g, r), ImageChops.subtract(g, b))
    mask = mask.point(lambda p: 255 if p > 22 else 0)
    pixels = mask.load()
    for y in range(image.height - 1, round(16 * scale), -1):
        for offset in range(round(8 * scale), round(48 * scale), max(1, round(3 * scale))):
            x = image.width - offset
            if not pixels[x, y]:
                continue
            start = y
            while start and pixels[x, start - 1]:
                start -= 1
            if y - start < 24 * scale:
                continue
            box = mask.crop((0, start, image.width, y + 1)).getbbox()
            if box and box[2] - box[0] >= 25 * scale:
                pad = round(6 * scale)
                return box[0] + pad, start + pad, box[2] - pad, y - pad + 1
    return None

def search_area(image, frame):
    px = frame.px
    return image.crop((px(96),px(44),frame.left-px(62),px(68)))


def idle_search_field(image, frame):
    """Normalize only the 4.2 leading caret adjacent to the empty search hint."""
    field = search_area(image, frame)
    px = frame.px
    if field.width < px(84):
        return None, False
    focused = False
    # A hint glyph can touch the caret at 100% scaling. Test the two
    # legitimate edges, without discarding a single character pixel.
    for end in (px(5),px(4)):
        prefix = field.crop((0, 0, end, field.height))
        clean = without_caret(prefix, frame.scale)
        if clean is not prefix:
            field.paste(clean, (0, 0))
            focused = True
            break
    bounds = ink(field)
    if not bounds or bounds[0] < px(2) or bounds[2] > px(32):
        return None, False
    return field, focused


def check_search_frame(image, frame, original):
    if (detect_frame(image, frame.scale) != frame
            or frame.title(image).tobytes() != frame.title(original).tobytes()
            or enabled(frame.button(image))
            or ink(without_caret(frame.draft(image), frame.scale))):
        raise WrongConversation('微信页面或草稿已变化，未开始搜索。')


def open_local_search(composer, frame, original):
    before = composer.capture()
    check_search_frame(before, frame, original)
    field, _ = idle_search_field(before, frame)
    px = frame.px
    if field is None or not matches_text(field.crop((0, 0, px(38), field.height)), '搜索', frame.scale):
        raise WrongConversation('微信搜索栏已有内容或未显示「搜索」，请清空搜索栏后重试。')
    now = composer.capture()
    check_search_frame(now, frame, original)
    current, focused = idle_search_field(now, frame)
    if current is None or current.tobytes() != field.tobytes():
        raise WrongConversation('微信搜索栏发生变化，未开始搜索。')
    if focused:
        return current.tobytes()
    composer.click((px(119), px(55)))
    deadline = time.monotonic() + 1.15
    while time.monotonic() < deadline:
        time.sleep(.065)
        now = composer.capture()
        check_search_frame(now, frame, original)
        current, focused = idle_search_field(now, frame)
        if focused and current is not None and matches_text(
                current.crop((0, 0, px(38), current.height)), '搜索', frame.scale):
            return current.tobytes()
    raise WrongConversation('未确认微信搜索栏获得焦点，未输入内容。')


def same_search_field(before, after, frame):
    # The query was already verified on the result frame. Compare pixels now:
    # running OCR again here would create a second race before selection.
    def snapshot(image):
        field = search_area(image, frame)
        w = field.width - frame.px(23)
        label = without_caret(field.crop((0, 0, w, field.height)), frame.scale)
        return (label.tobytes(), field.crop((w, 0, field.width, field.height)).tobytes())
    return snapshot(before) == snapshot(after)


def query_matches(image, frame, name):
    field = search_area(image, frame)
    label = field.crop((0, 0, field.width-frame.px(23), field.height))
    return reads_message(without_caret(label, frame.scale), name, frame.scale)


def search_target(composer, frame, original):
    name = composer.name
    if len(name)>36 or any(not c.isprintable() or ord(c)>65535 for c in name):
        raise WrongConversation('名称过长或含特殊字符，请打开目标会话。')
    if ' ' in name:
        # Search OCR merges spaces. Never choose a potentially different result.
        raise WrongConversation('备注中有空格，请先在微信打开目标聊天，以核对完整备注。')
    px = frame.px
    hint = open_local_search(composer, frame, original)
    first = composer.capture()
    check_search_frame(first, frame, original)
    field, _ = idle_search_field(first, frame)
    if field is None or field.tobytes() != hint:
        raise WrongConversation('搜索栏在输入前发生变化，未输入联系人名称。')
    for ch in name:
        composer.post(0x0102,ord(ch),1)
    end = time.monotonic()+2.4
    while time.monotonic()<end:
        time.sleep(.16)
        image=composer.capture()
        check_search_frame(image, frame, original)
        if not query_matches(image, frame, name):
            continue
        box=(px(60),px(80),frame.left-px(12),image.height)
        side=image.crop(box)
        if side.tobytes()==original.crop(box).tobytes():
            continue
        # Only rows under a local contact heading; never enter a search
        # result with Enter (which could submit a chat draft).
        rows=asyncio.run(recognize(side.resize((side.width*2,side.height*2)), 'zh-Hans-CN', positions=True))
        section=False
        found=[]
        for text,x,y in sorted(rows,key=lambda r:r[2]):
            if x < px(36):
                section=text in ('联系人','群聊','最常使用','最近使用','朋友','功能','常用联系人')
            elif section and px(39)<=x<=px(88) and text==name:
                found.append((box[0]+round(x)+px(3),box[1]+round(y)))
        if len(found)>1:
            raise WrongConversation('微信搜索中存在同名联系人，未切换。')
        if len(found)==1:
            return found[0],image
    last=composer.capture()
    check_search_frame(last, frame, original)
    if query_matches(last,frame,name):
        current = composer.capture()
        check_search_frame(current, frame, original)
        if same_search_field(last, current, frame):
            composer.click((frame.left-px(68),px(55)))
    raise WrongConversation('微信没有显示可核对的唯一搜索结果，未发送。请打开目标聊天。')

