import { DOMParser } from 'linkedom'
import { zstdDecompressSync } from 'node:zlib'

export function safeSnsResourceUrl(value: string): string | undefined {
  try { const u = new URL(value.replace(/^http:/i, 'https:')); if (u.protocol !== 'https:' || u.username || u.password || u.port) return; if (!['qpic.cn', 'qlogo.cn', 'weixin.qq.com', 'wxapp.tc.qq.com'].some(d => u.hostname === d || u.hostname.endsWith('.' + d))) return; return u.href } catch { return }
}

/** The CDN token signs the resource path, including its size suffix. */
export function formatSnsMediaUrl(value: string, token?: string, encIdx?: string): string {
  const safe = safeSnsResourceUrl(value)
  if (!safe) return ''
  const result = new URL(safe)
  if (token) result.searchParams.set('token', token)
  if (encIdx && /^\d+$/.test(encIdx)) result.searchParams.set('idx', encIdx)
  else if (token && !result.searchParams.has('idx')) result.searchParams.set('idx', '1')
  return result.href
}

export function parseSnapshotSns(row: Record<string, any>) {
  let content = row.content
  if (Buffer.isBuffer(content) || content instanceof Uint8Array) {
    let bytes = Buffer.from(content)
    if (bytes.length > 8 * 1024 * 1024) throw Error('朋友圈内容超过大小上限')
    if (bytes.subarray(0, 4).equals(Buffer.from('28b52ffd', 'hex'))) bytes = zstdDecompressSync(bytes, { maxOutputLength: 8 * 1024 * 1024 })
    content = bytes.toString(bytes[0] === 0xff && bytes[1] === 0xfe || bytes[0] === 60 && bytes[1] === 0 ? 'utf16le' : 'utf8')
  }
  if (typeof content !== 'string' || Buffer.byteLength(content) > 8 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(content)) throw Error('朋友圈内容格式或长度不受支持')
  const doc = new DOMParser().parseFromString(content.replace(/^\uFEFF/, '').replace(/\0+$/, ''), 'text/xml'), object = doc.querySelector('TimelineObject, TimeLineObject, timelineobject')
  if (!object) throw Error('朋友圈缺少 TimelineObject')
  const text = (element: any, selector: string) => element?.querySelector(selector)?.textContent?.trim() || ''
  const url = (value: string) => { try { const u = new URL(value.replace(/^http:/i, 'https:')); return u.protocol === 'https:' && !u.username && !u.password ? u.href : '' } catch { return '' } }
  const media = [...object.querySelectorAll('mediaList > media, MediaList > Media, medialist > media, mediaList > Media, MediaList > media')].map((m: any) => {
    const source = m.querySelector('url, Url, URL'), thumb = m.querySelector('thumb, Thumb, thumbUrl, thumburl'), live = m.querySelector('livePhoto, livephoto, live')
    return { url: safeSnsResourceUrl(source?.textContent?.trim() || '') || '', thumb: safeSnsResourceUrl(thumb?.textContent?.trim() || '') || '', md5: text(m, 'md5') || source?.getAttribute('md5') || undefined,
      token: source?.getAttribute('token') || undefined, thumbToken: thumb?.getAttribute('token') || undefined, key: source?.getAttribute('key') || undefined, thumbKey: thumb?.getAttribute('key') || undefined, encIdx: source?.getAttribute('enc_idx') || undefined, thumbEncIdx: thumb?.getAttribute('enc_idx') || undefined,
      livePhoto: live ? { url: url(text(live, 'url')), thumb: url(text(live, 'thumb')), key: live.querySelector('url')?.getAttribute('key') || undefined } : undefined }
  })
  const comments = [...doc.querySelectorAll('commentList > comment, CommentList > Comment')].map((c: any) => ({ id: text(c, 'commentId, commentID, id'), nickname: text(c, 'nickname, nickName') || text(c, 'username'), content: text(c, 'content'), refCommentId: text(c, 'refCommentId, replyCommentId') }))
  const location = object.querySelector('location')
  const direct = (key:string) => [...object.children].find(n=>n.nodeName.toLowerCase()===key)?.textContent?.trim()
  const rawTime = Number(direct('createtime') || direct('create_time')) || Number(row.create_time)
  const createTime = rawTime >= 1e12 ? Math.floor(rawTime / 1000) : rawTime
  const id = direct('id') || String(row.tid)
  return { id, tid: String(row.tid), username: String(row.user_name || text(object, 'username')), nickname: text(object, 'nickname'), createTime: Number.isSafeInteger(createTime) && createTime >= 0 ? createTime : 0,
    contentDesc: text(object, 'contentDesc, ContentDesc, contentdesc'), type: Number(text(object, 'ContentObject > contentStyle, contentObject > contentStyle, contentobject > contentstyle')) || 1, media,
    likes: [...doc.querySelectorAll('likeList > like, LikeList > Like')].map((like: any) => text(like, 'nickname, nickName') || text(like, 'username')).filter(Boolean), comments,
    location: location ? { latitude: Number(location.getAttribute('latitude')) || undefined, longitude: Number(location.getAttribute('longitude')) || undefined, city: location.getAttribute('city') || undefined, poiName: location.getAttribute('poiName') || undefined, poiAddress: location.getAttribute('poiAddress') || undefined } : undefined,
    linkTitle: text(object, 'ContentObject > title') || undefined, linkUrl: url(text(object, 'ContentObject > contentUrl')) || undefined, rawXml: content }
}
