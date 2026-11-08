import Markdown from 'react-markdown'

/** Remote release notes are data: no raw HTML, images, or executable links. */
export default function SafeReleaseNotes({ text }: { text: string }) {
  return <Markdown skipHtml disallowedElements={['img', 'iframe', 'video', 'audio', 'form', 'input']} urlTransform={url=>{
    try { const parsed = new URL(url); return ['https:', 'http:', 'mailto:'].includes(parsed.protocol) ? parsed.href : '' } catch { return '' }
  }}>{text.slice(0, 100000)}</Markdown>
}
