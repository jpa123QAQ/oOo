// Protocol and parser adapted from tingaidehua/wechat-article-downloader-skill (MIT).
// See resources/rebuild-licenses/official-history.txt for attribution and pinned source.
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { parseHTML } from 'linkedom'
import TurndownService from 'turndown'
import { atomicFile, contained, digest, escapeHtml, publicArticleUrl, requireValue, safeAssetUrl, TransferError, type TransferFetch } from './rebuildTransferCommon'

export type HistoryCredentials = Record<string, string>
export type HistoryItem = { url: string; title: string; publishedAt: number; author: string; digest: string; cover: string }
export type HistoryPage = { items: HistoryItem[]; nextOffset: number; more: boolean; fingerprint: string; entryCount: number }
export const officialUserAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Safari/537.36 MicroMessenger/7.0.20.1781 WindowsWechat UnifiedPCWindowsWechat(0xf2541f38)'
export const officialTarget = { name: '共产党员', alias: 'gcdyweixin', biz: 'MzA4ODUzNjAxOA==' }
export const profileUrl = (biz: string) => `https://mp.weixin.qq.com/mp/profile_ext?${new URLSearchParams({ action: 'home', __biz: biz, scene: '124' })}#wechat_redirect`
export function validBiz(biz: string) { requireValue(/^[A-Za-z0-9+/=]{8,128}$/.test(biz), '公众号标识无效'); return biz }
export function parseHistoryPage(payload: Record<string, any>, biz: string, offset: number): HistoryPage {
  const ret = payload.ret ?? payload.base_resp?.ret
  requireValue(ret !== undefined && /^-?\d+$/.test(String(ret)), '历史接口缺少返回状态')
  if (Number(ret)) throw new TransferError([-3, -6, -8, -13].includes(Number(ret)) ? 'auth_required' : 'remote_error', `微信历史接口返回 ${Number(ret)}`)
  requireValue(payload.can_msg_continue === 0 || payload.can_msg_continue === 1 || payload.can_msg_continue === '0' || payload.can_msg_continue === '1', '历史接口缺少末页标志，进度已保留')
  let raw = payload.general_msg_list ?? payload.list
  if (typeof raw === 'string') { try { raw = JSON.parse(raw) } catch { throw new TransferError('invalid_data', '历史列表格式无效') } }
  const list = Array.isArray(raw) ? raw : raw?.list
  requireValue(Array.isArray(list) && list.length <= 100, '历史列表格式无效')
  const items = new Map<string, HistoryItem>()
  for (const entry of list) {
    requireValue(entry && typeof entry === 'object', '历史列表包含无效记录')
    const primary = entry.app_msg_ext_info
    // Non-article broadcasts still advance the provider offset.
    if (!primary) continue
    requireValue(typeof primary === 'object', '文章记录格式无效')
    const children = primary.multi_app_msg_item_list ?? []
    requireValue(Array.isArray(children) && children.length <= 100, '多图文记录格式无效')
    for (const candidate of [primary, ...children]) {
      if (!candidate.content_url) continue // Withdrawn broadcasts have no downloadable article.
      const url = publicArticleUrl(String(candidate.content_url), biz)
      const publishedAt = Number(entry.comm_msg_info?.datetime ?? entry.create_time)
      requireValue(Number.isSafeInteger(publishedAt) && publishedAt > 0 && publishedAt <= 4102444800, '文章发布时间无效')
      items.set(url, { url, title: String(candidate.title || '无标题').slice(0, 2000), publishedAt, author: String(candidate.author || ''), digest: String(candidate.digest || ''), cover: safeAssetUrl(String(candidate.cover || '')) || '' })
    }
  }
  const advertisedMore = Number(payload.can_msg_continue) === 1
  const advertisedOffset = Number(payload.next_offset)
  // Verified on Windows 4.1.15.56: can_msg_continue=0 on EVERY nonempty page,
  // while later offsets still return older broadcasts. Confirm an empty terminal
  // page instead of trusting that flag on a populated page.
  const more = list.length > 0 || advertisedMore
  const nextOffset = Number.isSafeInteger(advertisedOffset) && advertisedOffset > offset ? advertisedOffset : offset + list.length
  requireValue(!more || (list.length > 0 && Number.isSafeInteger(nextOffset) && nextOffset > offset), '历史分页停止前进，进度已保留')
  return { items: [...items.values()], nextOffset: more ? nextOffset : offset, more, fingerprint: digest(JSON.stringify(list)), entryCount: list.length }
}

export class OfficialHistoryProvider {
  constructor(private fetch: TransferFetch) {}
  async page(biz: string, credentials: HistoryCredentials, offset: number, signal?: AbortSignal): Promise<HistoryPage> {
    validBiz(biz)
    requireValue((credentials.uin && credentials.key && credentials.pass_ticket) || (credentials.appmsg_token && credentials.pass_ticket), '请在微信内打开公众号历史页面后重新连接')
    const params = new URLSearchParams({ action: 'getmsg', __biz: biz, offset: String(offset), count: '10', f: 'json', is_ok: '1', scene: '124', x5: '0' })
    for (const key of ['uin', 'key', 'pass_ticket', 'appmsg_token', 'wxtoken', 'poc_token']) if (credentials[key]) params.set(key, credentials[key])
    const cookie = ['pass_ticket', 'wap_sid2', 'wxuin', 'wxtokenkey', 'poc_sid'].filter(k => credentials[k]).map(k => `${k}=${encodeURIComponent(credentials[k])}`).join('; ')
    const response = await this.fetch(`https://mp.weixin.qq.com/mp/profile_ext?${params}`, { maxBytes: 8 * 1024 * 1024, headers: { Cookie: cookie, 'User-Agent': officialUserAgent }, signal })
    if (response.status === 302 || response.status === 301 || response.status === 401 || response.status === 403) throw new TransferError('auth_required', '微信登录状态失效，请重新连接')
    requireValue(response.status === 200, `历史请求失败（${response.status}）`)
    let payload
    try { payload = JSON.parse(response.body.toString('utf8')) } catch { throw new TransferError('auth_required', '微信返回验证页面，请在微信中完成验证后重新连接') }
    return parseHistoryPage(payload, biz, offset)
  }
  async refresh(biz: string, credentials: HistoryCredentials, signal?: AbortSignal): Promise<HistoryCredentials> {
    if (credentials.poc_token) return credentials
    const url = new URL(profileUrl(biz)); url.hash = ''
    for (const key of ['uin', 'key', 'pass_ticket', 'appmsg_token']) if (credentials[key]) url.searchParams.set(key, credentials[key])
    const response = await this.fetch(url.href, { maxBytes: 8 * 1024 * 1024, headers: { Cookie: 'wxtokenkey=777' }, signal })
    const token = response.body.toString('utf8').match(/poc_token\s*:\s*["']([^"']{1,8192})["']/)?.[1]
    const sid = response.headers['set-cookie']?.match(/(?:^|[,;]\s*)poc_sid=([^;,\s]+)/)?.[1]
    return { ...credentials, ...(token ? { poc_token: token } : {}), ...(sid ? { poc_sid: decodeURIComponent(sid) } : {}) }
  }
}

export function authenticatedArticleFetch(fetch: TransferFetch, credentials: HistoryCredentials): TransferFetch {
  return async (value, options) => {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname === 'mp.weixin.qq.com' && (url.pathname === '/s' || url.pathname.startsWith('/s/'))) {
      for (const key of ['uin', 'key', 'pass_ticket', 'appmsg_token', 'poc_token']) if (credentials[key]) url.searchParams.set(key, credentials[key])
      const cookie = ['pass_ticket', 'poc_sid', 'wap_sid2', 'wxuin'].filter(key => credentials[key]).map(key => `${key}=${encodeURIComponent(credentials[key])}`).join('; ')
      return fetch(url.href, { ...options, headers: { ...options.headers, 'User-Agent': officialUserAgent, Cookie: cookie } })
    }
    // No login parameters or cookies may cross to an asset/CDN domain.
    return fetch(value, { ...options, headers: { 'User-Agent': officialUserAgent } })
  }
}

export async function captureHistoryCredentials(biz: string, roots: string[], options: { now?: number; maxBytes?: number; maxMs?: number } = {}) {
  validBiz(biz)
  const found = new Map<string, HistoryCredentials>(), started = Date.now(), cutoff = (options.now || Date.now()) - 60 * 60 * 1000
  const stack = [...roots], skipped = new Set(['video', 'filestorage', 'avatar', 'image', 'attachment', 'music', 'emoji', 'crashpad', 'gpucache'])
  let files = 0, bytes = 0, directories = 0, truncated = false
  while (stack.length) {
    if (Date.now() - started > (options.maxMs ?? 20000) || files >= 5000 || directories >= 20000 || bytes >= (options.maxBytes ?? 512 * 1024 * 1024)) { truncated = true; break }
    const dir = stack.pop()!; directories++
    let entries
    try { entries = await fs.readdir(dir, { withFileTypes: true }) } catch { continue }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const file = join(dir, entry.name)
      if (entry.isDirectory()) { if (!skipped.has(entry.name.toLowerCase())) stack.push(file); continue }
      if (!entry.isFile()) continue
      try {
        const stat = await fs.lstat(file)
        if (!stat.isFile() || stat.isSymbolicLink() || stat.mtimeMs < cutoff || stat.size > 64 * 1024 * 1024) continue
        if (bytes + stat.size > (options.maxBytes ?? 512 * 1024 * 1024)) { truncated = true; continue }
        if (files >= 5000 || Date.now() - started > (options.maxMs ?? 20000)) { truncated = true; break }
        files++; bytes += stat.size
        const data = await fs.readFile(file)
        // ASCII and UTF-16LE caches; never return a raw URL to renderer/logs.
        for (const text of [data.toString('latin1'), data.toString('utf16le')]) {
          for (const match of text.matchAll(/https?:\/\/[A-Za-z0-9:/?.&=+%_~#;,@!\-*()]{1,16384}/g)) {
            try {
              const url = new URL(match[0].replace(/&amp;/g, '&'))
              if (url.protocol !== 'https:' || url.hostname !== 'mp.weixin.qq.com' || url.port || url.username || url.password || url.searchParams.get('__biz') !== biz) continue
              const fields: HistoryCredentials = {}
              for (const key of ['uin', 'key', 'pass_ticket', 'appmsg_token', 'wxtoken', 'poc_token', 'poc_sid', 'wap_sid2', 'wxuin', 'clientversion', 'devicetype']) { const value = url.searchParams.get(key); if (value && value.length < 16384 && !/[\r\n]/.test(value)) fields[key] = value }
              if ((fields.uin && fields.key && fields.pass_ticket) || (fields.appmsg_token && fields.pass_ticket)) found.set(digest(JSON.stringify(fields)), fields)
            } catch { /* Ignore malformed cache records. */ }
          }
        }
      } catch { /* The running client may rotate its caches. */ }
    }
  }
  return { candidates: [...found.values()].slice(-20).reverse(), summary: { files, bytes, truncated, candidates: found.size } }
}

const allowedTags = new Set('div section article p span h1 h2 h3 h4 h5 h6 strong b em i u s del blockquote pre code ul ol li br hr table thead tbody tr td th a img video audio source figure figcaption sup sub'.split(' '))
export async function exportHistoryArticle(item: HistoryItem, root: string, fetch: TransferFetch, signal?: AbortSignal) {
  const response = await fetch(item.url, { maxBytes: 16 * 1024 * 1024, signal })
  if (response.status !== 200) throw new TransferError('article_unavailable', `文章请求失败（${response.status}）`)
  const { document } = parseHTML(response.body.toString('utf8'))
  const content = document.querySelector('#js_content, .rich_media_content')
  requireValue(content, '文章正文不可用，可能已删除或需要在微信中验证')
  const title = document.querySelector('#activity-name, .rich_media_title')?.textContent?.trim() || item.title
  for (const node of [...content.querySelectorAll('script,style,iframe,object,embed,form,input,button,base,svg,math,template,link,meta')]) node.remove()
  const directory = contained(root, digest(item.url).slice(0, 24))
  await fs.mkdir(directory, { recursive: true, mode: 0o700 })
  const assetErrors: string[] = [], assets = new Map<string, string>()
  for (const element of [content, ...content.querySelectorAll('*')]) {
    if (!allowedTags.has(element.localName)) { element.replaceWith(...element.childNodes); continue }
    const source = safeAssetUrl(element.getAttribute('data-src') || element.getAttribute('src') || '')
    const href = element.getAttribute('href')
    for (const attr of [...element.attributes]) element.removeAttribute(attr.name)
    if (element.localName === 'a' && href) {
      try { const link = new URL(href, item.url); if (link.protocol === 'https:' && !link.username && !link.password) { for (const key of ['uin', 'key', 'pass_ticket', 'appmsg_token', 'poc_token', 'poc_sid', 'wap_sid2', 'wxuin', 'wxtoken', 'wxtokenkey']) link.searchParams.delete(key); element.setAttribute('href', link.href); element.setAttribute('rel', 'noreferrer noopener') } } catch { /* Plain text link. */ }
    }
    if (!['img', 'source', 'video', 'audio'].includes(element.localName)) continue
    if (!source) { assetErrors.push('不支持的媒体地址'); element.remove(); continue }
    try {
      let local = assets.get(source)
      if (!local) {
        const asset = await fetch(source, { maxBytes: 64 * 1024 * 1024, signal })
        requireValue(asset.status === 200, '文章媒体无法下载')
        const mime = asset.headers['content-type']?.split(';')[0]
        const suffix = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp', 'video/mp4': '.mp4', 'audio/mpeg': '.mp3' } as Record<string, string>)[mime || '']
        requireValue(suffix, '文章媒体格式不受支持')
        local = `media/${digest(asset.body)}${suffix}`
        await atomicFile(contained(directory, local), asset.body); assets.set(source, local)
      }
      element.setAttribute('src', local)
      if (['video', 'audio'].includes(element.localName)) element.setAttribute('controls', '')
    } catch (error) { if (signal?.aborted) throw error; assetErrors.push('文章媒体下载失败'); element.remove() }
  }
  const html = content.outerHTML, markdown = new TurndownService({ headingStyle: 'atx', bulletListMarker: '-' }).turndown(html)
  const metadata = { ...item, title, contentHtml: html, markdown, assets: assets.size, assetErrors }
  const offline = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(title)}</title><style>body{max-width:800px;margin:40px auto;padding:0 24px;line-height:1.9;overflow-wrap:anywhere}img,video{max-width:100%;height:auto}pre{white-space:pre-wrap}</style><h1>${escapeHtml(title)}</h1><p>${new Date(item.publishedAt * 1000).toISOString()} · ${escapeHtml(item.author)}</p>${html}</html>`
  await atomicFile(contained(directory, 'article.html'), offline)
  await atomicFile(contained(directory, 'article.md'), `# ${title.replace(/[\r\n]/g, ' ')}\n\n${item.url}\n\n${markdown}\n`)
  await atomicFile(contained(directory, 'article.json'), JSON.stringify(metadata, null, 2))
  return { directory, assetErrors: assetErrors.length, title }
}
