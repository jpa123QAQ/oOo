import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { dirname, join, resolve, relative, isAbsolute } from 'node:path'

export class TransferError extends Error {
  constructor(public readonly code: string, message: string) { super(message) }
}
export function requireValue(value: unknown, message: string): asserts value {
  if (!value) throw new TransferError('invalid_data', message)
}
export const digest = (value: string | Buffer, algorithm = 'sha256') => createHash(algorithm).update(value).digest('hex')
export const sleepTransfer = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal?.aborted) return reject(new TransferError('cancelled', '任务已暂停'))
  const onAbort = () => { clearTimeout(timer); reject(new TransferError('cancelled', '任务已暂停')) }
  const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
  signal?.addEventListener('abort', onAbort, { once: true })
})
export async function atomicFile(file: string, data: string | Buffer) {
  await fs.mkdir(dirname(file), { recursive: true, mode: 0o700 })
  const temporary = `${file}.${randomUUID()}.tmp`
  try { await fs.writeFile(temporary, data, { flag: 'wx', mode: 0o600 }); await fs.rename(temporary, file) }
  finally { await fs.rm(temporary, { force: true }).catch(() => {}) }
}
export function contained(root: string, ...parts: string[]) {
  const file = resolve(root, ...parts), rel = relative(resolve(root), file)
  requireValue(rel && !rel.startsWith('..') && !isAbsolute(rel), '导出路径超出任务目录')
  return file
}
export function publicArticleUrl(value: string, biz?: string): string {
  let url: URL
  try { url = new URL(value.replace(/&amp;/g, '&').replace(/^http:/, 'https:'), 'https://mp.weixin.qq.com') }
  catch { throw new TransferError('invalid_url', '公众号文章地址无效') }
  requireValue(url.protocol === 'https:' && url.hostname === 'mp.weixin.qq.com' && !url.port && !url.username && !url.password, '仅支持微信公众平台文章')
  requireValue(url.pathname === '/s' || /^\/s\/[A-Za-z0-9_-]+$/.test(url.pathname), '地址不是公众号文章')
  if (biz && url.searchParams.has('__biz')) requireValue(url.searchParams.get('__biz') === biz, '文章不属于所选公众号')
  // Never put client login credentials in checkpoints or exports.
  const allowed = new Set(['__biz', 'mid', 'idx', 'sn', 'chksm'])
  for (const key of [...url.searchParams.keys()]) if (!allowed.has(key)) url.searchParams.delete(key)
  url.searchParams.sort(); url.hash = ''
  return url.href
}
export function safeAssetUrl(value: string): string | undefined {
  try {
    const url = new URL(value.replace(/^http:/, 'https:'), 'https://mp.weixin.qq.com')
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return
    if (!['mmbiz.qpic.cn', 'mmbiz.qlogo.cn', 'mp.weixin.qq.com', 'res.wx.qq.com'].includes(url.hostname)) return
    return url.href
  } catch { return }
}
export type FetchResult = { status: number; body: Buffer; headers: Record<string, string> }
export type TransferFetch = (url: string, options: { headers?: Record<string, string>; maxBytes: number; signal?: AbortSignal }) => Promise<FetchResult>
export const csvCell = (value: unknown) => `"${String(value ?? '').replace(/^[\s]*[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`
export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
export const jobDirectory = (root: string, kind: string, id: string) => join(root, `${kind}-${id}`)
