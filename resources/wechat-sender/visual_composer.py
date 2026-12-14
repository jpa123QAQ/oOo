"""Windows Weixin 4.2 fallback for a visible chat rendered as a single Qt canvas.

Only the current conversation can be used. No desktop capture, clipboard,
global input, logging of recognized text or retrying a submission.
"""
from __future__ import annotations

import asyncio
import ctypes
from ctypes import wintypes
from dataclasses import dataclass
from functools import lru_cache
import re
import time

from PIL import Image, ImageGrab, ImageOps, ImageChops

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


async def recognize(image, language='zh-Hans-CN', words=False):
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
    for zoom in (2, 3, 4):
        if ''.join(t for t, _ in lines(image, zoom / scale)) == expected:
            return True
    return False


def reads_message(image, expected, scale):
    compact = expected.replace(' ', '')
    if not compact:
        return False
    if matches_text(image, compact, scale):
        return True
    # Avoid an editor full of background pixels dominating text recognition.
    # Keep every non-background pixel and require an exact result.
    bounds = ink(image)
    if not bounds:
        return False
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
                           self.right - self.px(78), self.px(77)))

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


def empty(image, scale):
    bounds = ink(image)
    return not bounds or (bounds[2] - bounds[0] <= max(1, round(scale))
                         and bounds[3] - bounds[1] <= round(23 * scale)
                         and bounds[0] < round(12 * scale))


def enabled(button):
    # Test a patch inside the button and outside its label.
    red, green, blue = button.getpixel((round(button.width * .06), button.height // 2))
    return green > red + 35 and green > blue + 18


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


def verify_title(image, frame, name):
    if not name or re.search(r'\s|…|\.\.\.', name):
        raise WrongConversation('无法完整核对会话名称，请在微信确认收件人。')
    title = frame.title(image)
    bounds = ink(title)
    if (not bounds or not 0 < bounds[0] < frame.px(34)
            or bounds[1] <= 0 or bounds[2] >= title.width or bounds[3] >= title.height
            or not frame.px(4) <= bounds[3] - bounds[1] <= frame.px(26)):
        raise WrongConversation('暂时读不到微信聊天标题，请展开目标聊天后重新核对。')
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


class CanvasComposer:
    def __init__(self, hwnd, name, check_window):
        self.hwnd = hwnd
        self.name = name
        self.check_window = check_window
        self.scale = (user32.GetDpiForWindow(hwnd) or 96) / 96
        self.frame = None

    def capture(self):
        self.check_window()
        rect = wintypes.RECT()
        if not user32.GetClientRect(self.hwnd, ctypes.byref(rect)) or not rect.right or not rect.bottom:
            raise VisualUnavailable('微信窗口不可见，请恢复后重试。')
        image = ImageGrab.grab(window=self.hwnd)
        if image.size != (rect.right, rect.bottom):
            raise VisualUnavailable('微信窗口大小已变，请重新连接。')
        return image

    def verify_connection(self):
        # A restored or newly selected window can paint its previous title
        # for one frame. Re-read only on connection, never after typing.
        try:
            self.inspect()
        except WrongConversation:
            time.sleep(.14)
            self.inspect()

    def inspect(self, check_button=True):
        image = self.capture()
        frame = detect_frame(image, self.scale)
        if self.frame and self.frame != frame:
            raise VisualUnavailable('微信输入区位置已改变，请重新核对草稿。')
        verify_title(image, frame, self.name)
        if check_button and not matches_text(frame.button(image), '发送', self.scale):
            raise VisualUnavailable('微信发送按钮无法核实，草稿已保留。')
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
            bounds = ink(self.frame.draft(image))
            if not bounds:
                return
            left, top, right, bottom = bounds
            if (right - left > self.frame.px(3) or left >= self.frame.px(12)
                    or bottom - top > self.frame.px(23) or time.monotonic() >= deadline):
                break
            time.sleep(.07)
            image = self.inspect()
        raise VisualUnavailable('微信已有草稿或输入框状态不明，未写入文字。')

    def prepare(self, text):
        if not text or len(text) > 160 or any(not ch.isprintable() or ord(ch) > 0xffff for ch in text):
            raise VisualUnavailable('当前微信兼容模式仅能核对 160 字以内的单行普通文字。')
        image = self.inspect()
        self.require_empty(image)
        self.click(self.frame.input_point)
        time.sleep(.10)
        image = self.inspect()
        self.require_empty(image)
        for ch in text:
            self.post(0x0102, ord(ch), 1)  # WM_CHAR, never a submit key
        time.sleep(.18)
        return self.inspect(check_button=False)


    def submit_verified(self, text):
        image = self.inspect()
        frame = self.frame
        if not enabled(frame.button(image)):
            raise VisualUnavailable('微信发送按钮尚未启用，请检查草稿。')
        if not reads_message(frame.draft(image), text, self.scale):
            # An insertion caret can merge with the final glyph. Only retry
            # recognition of a changed caret-sized strip, never the click.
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
                if (diff[2] - diff[0] > frame.px(3) or diff[3] - diff[1] > frame.px(23)
                        or not reads_message(frame.draft(new), text, self.scale)):
                    raise VisualUnavailable('未能核实微信草稿内容，请在微信核对后再发送。')
                image = new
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
            diff = ImageChops.difference(frame.draft(image), frame.draft(current)).getbbox()
            if not diff:
                break
            if (diff[2] - diff[0] > frame.px(3) or diff[3] - diff[1] > frame.px(23)
                    or time.monotonic() >= deadline):
                raise VisualUnavailable('微信文字已变化，本次未发送。')
            time.sleep(.06)
        try:
            self.click(frame.send_point)
            deadline = time.monotonic() + 4.5
            while time.monotonic() < deadline:
                time.sleep(.12)
                latest = self.capture()
                if detect_frame(latest, self.scale) != frame:
                    break
                if enabled(frame.button(latest)) or not empty(frame.draft(latest), self.scale):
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
        if bubble is None or bubble == outgoing_bubble(old, self.scale) and (
                now.crop(bubble).tobytes() == old.crop(bubble).tobytes()):
            return False
        return reads_message(now.crop(bubble), text, self.scale)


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
