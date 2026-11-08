import { zstdDecompressSync } from 'node:zlib'

export function snapshotMessageText(value: unknown): string {
  if (typeof value === 'string') return value
  if (!(value instanceof Uint8Array)) return ''
  let bytes = Buffer.from(value)
  if (bytes.length > 16 * 1024 * 1024) return ''
  if (bytes.subarray(0, 4).equals(Buffer.from('28b52ffd', 'hex'))) {
    try { bytes = zstdDecompressSync(bytes, { maxOutputLength: 16 * 1024 * 1024 }) } catch { return '' }
  }
  return bytes.toString('utf8')
}

export function snapshotMediaIdentifiers(row: Record<string, any>) {
  const content = snapshotMessageText(row.message_content) || snapshotMessageText(row.compress_content)
  const packed = row.packed_info_data instanceof Uint8Array ? Buffer.from(row.packed_info_data).toString('latin1') : typeof row.packed_info_data === 'string' ? Buffer.from(row.packed_info_data, /^[a-f0-9]+$/i.test(row.packed_info_data) ? 'hex' : 'base64').toString('latin1') : ''
  const filename = /([a-f0-9]{32}(?:_raw)?)\.(dat|mp4)/i.exec(packed)?.[1] || /([a-f0-9]{32})/i.exec(packed)?.[1]
  const md5 = /\bmd5\s*=\s*['"]([a-f0-9]{32})['"]/i.exec(content)?.[1]
  return { content, imageMd5: md5?.toLowerCase(), imageDatName: filename?.replace(/_raw$/, '').toLowerCase(), videoMd5: (filename || md5)?.toLowerCase() }
}
