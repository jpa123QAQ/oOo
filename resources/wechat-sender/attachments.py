"""Stage local attachments in a verified chat without opening a Weixin picker."""
import ctypes
from pathlib import Path
import time
from PIL import Image, ImageChops, ImageOps, ImageStat
import visual_composer as vc

user = ctypes.WinDLL('user32')
user.GetAsyncKeyState.restype = ctypes.c_short


def card(draft, scale):
    clean = vc.without_caret(draft, scale)
    box = vc.ink(clean)
    if not box:
        return None
    x, y, r, b = box
    if x > 20*scale or y > 22*scale or r-x < 28*scale or b-y < 26*scale:
        return None
    return clean.crop(box)


def matches_image(preview, path):
    with Image.open(path) as src:
        if src.width * src.height > 50000000:
            return False
        image = ImageOps.exif_transpose(src).convert('RGB')
        if abs(image.width * preview.height / (image.height * preview.width) - 1) > .045:
            return False
        difference = ImageChops.difference(image.resize((32, 32)), preview.resize((32, 32)))
        return max(ImageStat.Stat(difference).mean) < 18


def attachment_frame(image, previous):
    frame = vc.detect_frame(image, previous.scale)
    if (frame.left, frame.right, frame.bottom) != (previous.left, previous.right, previous.bottom):
        raise vc.VisualUnavailable('微信窗口位置已变化，请先核对附件。')
    return frame


def submit_card(composer, snapshot):
    frame = composer.frame
    current = composer.inspect()
    if (not vc.enabled(frame.button(current))
            or frame.title(snapshot).tobytes() != frame.title(current).tobytes()
            or vc.without_caret(frame.draft(snapshot), frame.scale).tobytes()
            != vc.without_caret(frame.draft(current), frame.scale).tobytes()):
        raise vc.VisualUnavailable('微信附件或收件人已变化，未点击发送。')
    try:
        composer.click(frame.send_point)
        end = time.monotonic() + 4.5
        while time.monotonic() < end:
            time.sleep(.15)
            latest = composer.capture()
            after = attachment_frame(latest, frame)
            if vc.enabled(after.button(latest)) or not vc.empty(vc.without_caret(after.draft(latest), frame.scale), frame.scale):
                continue
            vc.verify_title(latest, after, composer.name)
            area = (frame.right - frame.px(215), max(frame.px(88), frame.top-frame.px(138)),
                    frame.right-frame.px(54), frame.top-frame.px(4))
            new_area = (area[0], area[1]+after.top-frame.top, area[2], area[3]+after.top-frame.top)
            diff = ImageChops.difference(current.crop(area), latest.crop(new_area)).convert('L')
            if sum(diff.histogram()[9:]) > 500 * frame.scale**2:
                return '已提交附件给微信客户端。'
    except Exception as error:
        raise vc.PendingSubmission('附件提交结果待核对，请勿重发。') from error
    raise vc.PendingSubmission('附件提交结果待核对，请勿重发。')


def stage(composer, path):
    from file_clipboard import transfer
    composer.require_empty(composer.inspect())
    composer.click(composer.frame.input_point)
    time.sleep(.12)
    composer.require_empty(composer.inspect())
    with transfer(path) as unchanged:
        if not unchanged():
            raise vc.VisualUnavailable('剪贴板已变化，未提交附件。')
        # Never simulate global modifiers or send a literal V into another app.
        if user.GetAsyncKeyState(17) & 0x8000:
            composer.post(0x100, 86, 0x2f0001)
            composer.post(0x101, 86, 0xc02f0001)
        else:
            composer.post(0x302, 0, 0)
        end = time.monotonic() + 2
        while time.monotonic() < end:
            time.sleep(.12)
            image = composer.capture()
            if not unchanged():
                raise vc.VisualUnavailable('剪贴板已更新，请核对微信草稿。')
            composer.frame = attachment_frame(image, composer.frame)
            vc.verify_title(image, composer.frame, composer.name)
            if vc.enabled(composer.frame.button(image)):
                preview = card(composer.frame.draft(image), composer.scale)
                if preview is not None:
                    return image, preview
    raise vc.VisualUnavailable('微信未接受后台粘贴，未点击发送。请核对草稿，可按住 Ctrl 点击发送并保持至预览加载。')


def send_attachment(composer, spec):
    if not isinstance(spec, dict) or spec.get('kind') not in ('image', 'file'):
        raise vc.VisualUnavailable('附件无效，请重新选择。')
    path = Path(spec.get('path', ''))
    if (not path.is_absolute() or len(path.drive) != 2 or ':' in str(path)[2:]
            or path.is_symlink() or not path.is_file() or path.suffix.lower() in ('.lnk', '.url')):
        raise vc.VisualUnavailable('请重新选择本地文件。')
    def unchanged():
        info = path.stat()
        return (info.st_size == spec.get('size') and 0 < info.st_size <= 1024**3
                and abs(info.st_mtime*1000 - spec.get('mtime', 0)) < 1)
    if not unchanged():
        raise vc.VisualUnavailable('附件已变化，请重新选择。')
    is_picture = path.suffix.lower() in ('.png', '.jpg', '.jpeg', '.bmp', '.webp', '.gif')
    if spec['kind'] == 'image' and not is_picture:
        raise vc.VisualUnavailable('请重新选择图片。')
    image, preview = stage(composer, path)
    px = composer.frame.px
    file_tile = abs(preview.width - px(226)) <= px(3) and abs(preview.height - px(60)) <= px(3)
    if not unchanged() or (not file_tile and not (is_picture and matches_image(preview, path))):
        raise vc.VisualUnavailable('附件预览与选择不符，请在微信核对。')
    return submit_card(composer, image)

