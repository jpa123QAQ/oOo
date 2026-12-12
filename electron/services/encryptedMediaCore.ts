// Independent port of the cache/range protocol documented by rmqg/wechat-digest
// and thisnick/agent-wechat (MIT). No client injection or license components.
import { createDecipheriv, createHash, randomUUID } from 'node:crypto'
import { constants, createReadStream, promises as fs } from 'node:fs'
import { request } from 'node:http'
import { dirname, toNamespacedPath } from 'node:path'
import { DOMParser } from 'linkedom'
import { digest, requireValue, TransferError } from './rebuildTransferCommon'

type ProtoField = { number: number; wire: number; value: bigint | Buffer }
export type CdnRoute = { version: number; uin: string; auth: Buffer; ips: string[]; clientVersion: number; clientOs: string }
export type MediaDescriptor = { kind: 'image' | 'video' | 'live' | 'file'; variant: string; fileId: string; aesKey: Buffer; filetype: number; size: number; md5?: string; expires?: number; filename?: string }
export function protobuf(data: Buffer): ProtoField[] {
  requireValue(data.length <= 512 * 1024, 'CDN 配置超过大小限制')
  let at = 0
  const varint = () => {
    let out = 0n
    for (let i = 0; i < 10; i++) {
      requireValue(at < data.length, 'CDN 配置被截断')
      const b = data[at++]; requireValue(i < 9 || b <= 1, 'CDN 配置整数溢出')
      out |= BigInt(b & 127) << BigInt(i * 7)
      if (!(b & 128)) return out
    }
    throw new TransferError('invalid_data', 'CDN 配置整数过长')
  }
  const fields: ProtoField[] = []
  while (at < data.length) {
    const tag = Number(varint()), number = tag >>> 3, wire = tag & 7
    requireValue(number > 0 && number <= 10000 && (wire === 0 || wire === 2), '不支持的 CDN 配置格式')
    let value: bigint | Buffer = varint()
    if (wire === 2) { const size = Number(value); requireValue(Number.isSafeInteger(size) && size <= data.length - at, 'CDN 配置字段被截断'); value = data.subarray(at, at + size); at += size }
    fields.push({ number, wire, value }); requireValue(fields.length <= 10000, 'CDN 配置字段过多')
  }
  return fields
}
function one(fields: ProtoField[], n: number, wire: 0 | 2, optional = false): any {
  const values = fields.filter(f => f.number === n)
  if (!values.length && optional) return wire === 0 ? 0n : Buffer.alloc(0)
  requireValue(values.length === 1 && values[0].wire === wire, 'CDN 配置字段缺失或重复')
  return values[0].value
}
export function publicIPv4(ip: string) {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4 || parts.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false
  const [a, b, c] = parts
  return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && (b === 0 || b === 168 || (b === 2 && c === 0))) || (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) || (a === 203 && b === 0 && c === 113))
}
export function parseCachedRoutes(data: Buffer, accountNames: string[], imageKey: string, filetype: number, clientVersion: number): CdnRoute {
  requireValue(Number.isInteger(clientVersion) && clientVersion > 0 && clientVersion <= 0xffffffff, '尚未读取微信客户端协议版本，请先连接公众号页面')
  requireValue(/^[0-9a-f]{16}$/i.test(imageKey) && accountNames.length > 0, '请先连接本人的微信并配置图片密钥')
  const bound: ProtoField[][] = []
  for (const record of protobuf(data).filter(f => f.number === 1 && f.wire === 2)) {
    const fields = protobuf(record.value as Buffer), raw = one(fields, 7, 2, true)
    if (!raw.length) continue
    const table = protobuf(raw), uin = String(one(table, 2, 0))
    if (accountNames.some(name => digest(uin + name, 'md5').slice(0, 16).toLowerCase() === imageKey.toLowerCase())) bound.push(table)
  }
  requireValue(bound.length === 1, 'CDN 缓存无法唯一对应当前微信账号，停止下载以避免串号')
  const table = bound[0], rules: { priority: number; id: bigint }[] = []
  for (const record of table.filter(f => f.number === 8 && f.wire === 2)) {
    const rule = protobuf(record.value as Buffer)
    requireValue(rule.every(f => f.number >= 1 && f.number <= 6 && f.wire === 0), 'CDN 路由条件不受支持')
    if ([[2, 1], [3, 1], [4, filetype], [5, 2]].every(([n, expected]) => [0n, BigInt(expected)].includes(one(rule, n, 0, true)))) rules.push({ priority: Number(BigInt.asIntN(32, one(rule, 1, 0))), id: one(rule, 6, 0) })
  }
  rules.sort((a, b) => a.priority - b.priority)
  requireValue(rules.length && (rules.length === 1 || rules[0].priority !== rules[1].priority), 'CDN 下载路由缺失或不唯一')
  const targets = table.filter(f => f.number === 7 && f.wire === 2).map(f => protobuf(f.value as Buffer)).filter(f => one(f, 1, 0) === rules[0].id)
  requireValue(targets.length === 1, 'CDN 服务器配置缺失或不唯一')
  const config = targets[0], auth = one(config, 8, 2), ips: string[] = []
  for (const item of config.filter(f => f.number === 3)) {
    requireValue(item.wire === 0, 'CDN 服务器地址无效')
    const raw = item.value as bigint, value = BigInt.asUintN(32, raw)
    requireValue(raw === value || raw === BigInt.asUintN(64, BigInt.asIntN(32, value)), 'CDN 服务器地址整数无效')
    const bytes = Buffer.alloc(4); bytes.writeUInt32LE(Number(value)); const ip = [...bytes].join('.')
    requireValue(publicIPv4(ip) && !ips.includes(ip), 'CDN 服务器地址无效'); ips.push(ip)
  }
  requireValue(ips.length > 0 && ips.length <= 32 && auth.length > 0 && auth.length <= 65536 && config.some(f => f.number === 7 && f.wire === 0 && f.value === 443n), 'CDN 服务器配置无效')
  return { version: Number(one(table, 1, 0)), uin: String(one(table, 2, 0)), auth, ips, clientVersion, clientOs: 'UnifiedPCWindows' }
}

export function packCdn(fields: Record<string, Buffer | string | number>) {
  const result: Buffer[] = []; let size = 0
  requireValue(Object.keys(fields).length <= 256, 'CDN 字段过多')
  for (const key of Object.keys(fields).sort()) {
    requireValue(/^[A-Za-z0-9_-]{1,128}$/.test(key), 'CDN 字段名无效')
    for (const value of [Buffer.from(key), Buffer.isBuffer(fields[key]) ? fields[key] as Buffer : Buffer.from(String(fields[key]))]) {
      size += 4 + value.length; requireValue(size <= 2 * 1024 * 1024, 'CDN 请求过大')
      const prefix = Buffer.alloc(4); prefix.writeUInt32BE(value.length); result.push(prefix, value)
    }
  }
  return Buffer.concat(result)
}
export function unpackCdn(data: Buffer): Record<string, Buffer> {
  requireValue(data.length <= 2 * 1024 * 1024, 'CDN 响应过大')
  const fields: Record<string, Buffer> = Object.create(null); let at = 0
  const read = () => { requireValue(at + 4 <= data.length, 'CDN 响应长度被截断'); const size = data.readUInt32BE(at); at += 4; requireValue(size <= data.length - at, 'CDN 响应字段被截断'); const result = data.subarray(at, at + size); at += size; return result }
  while (at < data.length) {
    const key = read().toString('ascii'), value = read()
    requireValue(/^[A-Za-z0-9_-]{1,128}$/.test(key) && !Object.hasOwn(fields, key) && Object.keys(fields).length < 256, 'CDN 响应字段重复或无效')
    fields[key] = value
  }
  return fields
}
const integer = (fields: Record<string, Buffer>, key: string) => {
  const value = fields[key]?.toString('ascii') || ''
  requireValue(/^-?\d{1,16}$/.test(value) && Number.isSafeInteger(Number(value)), 'CDN 响应整数无效')
  return Number(value)
}
export type CdnPost = (route: CdnRoute, path: string, fields: Record<string, Buffer | string | number>, signal?: AbortSignal) => Promise<Record<string, Buffer>>
export const postCdn: CdnPost = async (route, path, fields, signal) => {
  requireValue(['/download', '/downloadbig'].includes(path), 'CDN 请求路径无效')
  const body = packCdn(fields)
  for (const ip of route.ips) {
    requireValue(publicIPv4(ip), 'CDN 服务器地址无效')
    try {
      const raw = await new Promise<Buffer>((resolve, reject) => {
        const req = request({ hostname: ip, port: 443, path, method: 'POST', signal, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': body.length, 'User-Agent': 'MicroMessenger Client', 'C-Seq': String(fields.seq), Connection: 'close' } }, response => {
          if (response.statusCode !== 200) { response.resume(); reject(new TransferError('cdn_http', `CDN 请求失败（${response.statusCode}）`)); return }
          const chunks: Buffer[] = []; let length = 0
          response.on('data', chunk => { length += chunk.length; if (length > 2 * 1024 * 1024) response.destroy(new TransferError('invalid_data', 'CDN 响应过大')); else chunks.push(chunk) })
          response.on('end', () => resolve(Buffer.concat(chunks))); response.on('error', reject)
        })
        req.setTimeout(15000, () => req.destroy(new TransferError('timeout', 'CDN 请求超时'))); req.on('error', reject); req.end(body)
      })
      return unpackCdn(raw)
    } catch (error) { if (signal?.aborted || error instanceof TransferError && error.code !== 'timeout') throw error }
  }
  throw new TransferError('network_error', '当前微信缓存中的 CDN 服务器均无法连接')
}

export function mediaDescriptors(xml: string): MediaDescriptor[] {
  requireValue(xml.length <= 2 * 1024 * 1024 && !/<!DOCTYPE|<!ENTITY/i.test(xml), '消息媒体信息无效')
  const start = xml.indexOf('<msg'); if (start >= 0) xml = xml.slice(start)
  const doc = new DOMParser().parseFromString(xml, 'text/xml'), out: MediaDescriptor[] = []
  const add = (kind: MediaDescriptor['kind'], variant: string, fileId: string | null, key: string | null, length: string | null, md5: string | null, filetype: number, expires?: string | null, filename?: string | null) => {
    if (!fileId) return
    requireValue(fileId.length <= 8192 && !/[\x00-\x20]/.test(fileId) && !/^https?:/i.test(fileId), '不支持的消息 CDN 标识')
    requireValue(key && /^[0-9a-f]{32}$/i.test(key), '消息中缺少有效的媒体解密信息')
    const size = Number(length)
    requireValue(Number.isSafeInteger(size) && size > 0 && size <= 2 * 1024 * 1024 * 1024, '媒体大小缺失或超过 2 GB 限制')
    requireValue(!md5 || /^[0-9a-f]{32}$/i.test(md5), '消息媒体摘要无效')
    out.push({ kind, variant, fileId, aesKey: Buffer.from(key, 'hex'), filetype: filetype === 5 && size > 25 * 1024 * 1024 ? 7 : filetype, size, md5: md5?.toLowerCase() || undefined, expires: expires && /^\d+$/.test(expires) ? Number(expires) : undefined, filename: filename || undefined })
  }
  for (const n of [...doc.querySelectorAll('img')]) add('image', '原图', n.getAttribute('cdnbigimgurl'), n.getAttribute('aeskey'), n.getAttribute('hdlength'), n.getAttribute('md5'), 1, n.getAttribute('expiretime'))
  for (const n of [...doc.querySelectorAll('videomsg')]) {
    if (n.getAttribute('cdnrawvideourl')) add('video', '原视频', n.getAttribute('cdnrawvideourl'), n.getAttribute('cdnrawvideoaeskey'), n.getAttribute('rawlength'), n.getAttribute('rawmd5'), 4, n.getAttribute('expiretime'))
    else add('video', '消息视频', n.getAttribute('cdnvideourl'), n.getAttribute('aeskey'), n.getAttribute('length'), n.getAttribute('md5'), 4, n.getAttribute('expiretime'))
  }
  for (const n of [...doc.querySelectorAll('img')]) {
    // Windows messages use img/live/{fileid,size,duration}. Prefer a key attached
    // to that tuple; the parent key is only a candidate and MUST pass the same
    // server-source checksum and padding checks before publication.
    const live = n.querySelector('live')
    if (live) {
      const text = (tag: string) => live.querySelector(tag)?.textContent?.trim() || null
      add('live', '实况视频', text('fileid'), text('aeskey') || n.getAttribute('aeskey'), text('size'), text('md5'), 4, n.getAttribute('expiretime'))
    } else if (n.getAttribute('cdnvideourl')) add('live', '实况视频', n.getAttribute('cdnvideourl'), n.getAttribute('cdnvideoaeskey'), n.getAttribute('cdnvideolength'), n.getAttribute('cdnvideomd5'), 4, n.getAttribute('expiretime'))
  }
  for (const n of [...doc.querySelectorAll('appattach')]) {
    const text = (tag: string) => n.querySelector(tag)?.textContent?.trim() || null
    add('file', '原文件', text('cdnattachurl'), text('aeskey'), text('totallen'), text('md5') || doc.querySelector('appmsg > md5')?.textContent || null, 5, text('expiretime'), doc.querySelector('appmsg > title')?.textContent)
  }
  return out
}

const hardLinkUnavailable = new Set(['EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'])
let moveFileWithoutOverwrite: ((source: string, target: string) => number) | null | undefined

function moveVerifiedFileOnWindows(source: string, target: string): number | undefined {
  if (process.platform !== 'win32') return
  if (moveFileWithoutOverwrite === undefined) {
    try {
      const kernel = require('koffi').load('kernel32.dll')
      const move = kernel.func('int32 __stdcall MoveFileW(str16 source, str16 target)')
      const lastError = kernel.func('uint32 __stdcall GetLastError()')
      moveFileWithoutOverwrite = (from, to) => move(toNamespacedPath(from), toNamespacedPath(to)) ? 0 : lastError()
    } catch {
      moveFileWithoutOverwrite = null
    }
  }
  return moveFileWithoutOverwrite?.(source, target)
}

async function verifyExistingMedia(destination: string, bytes: number, sha256: string, signal?: AbortSignal) {
  const message = '目标位置已有不同文件'
  requireValue(!signal?.aborted, '任务已暂停')
  const stat = await fs.lstat(destination)
  requireValue(stat.isFile() && stat.size === bytes, message)
  const hash = createHash('sha256')
  let read = 0
  for await (const chunk of createReadStream(destination, { signal })) {
    read += chunk.length
    requireValue(read <= bytes, message)
    hash.update(chunk)
  }
  requireValue(read === bytes && hash.digest('hex') === sha256, message)
}

async function commitVerifiedMedia(temporary: string, destination: string, bytes: number, sha256: string, signal?: AbortSignal) {
  requireValue(!signal?.aborted, '任务已暂停')
  try {
    await fs.link(temporary, destination)
    return
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST') return verifyExistingMedia(destination, bytes, sha256, signal)
    if (!code || !hardLinkUnavailable.has(code)) throw error
  }

  requireValue(!signal?.aborted, '任务已暂停')
  // MoveFileW publishes a complete file and rejects an existing destination.
  const moved = moveVerifiedFileOnWindows(temporary, destination)
  if (moved === 0) return
  if (moved === 80 || moved === 183) return verifyExistingMedia(destination, bytes, sha256, signal)
  if (moved !== undefined && ![1, 17, 50, 120].includes(moved)) {
    throw new TransferError('write_failed', `媒体文件保存失败（Windows 错误 ${moved}）`)
  }

  // For volumes without either operation, copy only to a new name. Node
  // handles cleanup if the copy itself fails after creating the destination.
  try {
    await fs.copyFile(temporary, destination, constants.COPYFILE_EXCL)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    await verifyExistingMedia(destination, bytes, sha256, signal)
  }
}

export async function downloadEncryptedMedia(route: CdnRoute, descriptor: MediaDescriptor, destination: string, options: { post?: CdnPost; signal?: AbortSignal; progress?: (bytes: number, total: number) => void } = {}) {
  const { signal } = options, post = options.post || postCdn
  requireValue(!descriptor.expires || descriptor.expires * 1000 > Date.now(), '媒体已过期，服务器可能已不再保留')
  requireValue(descriptor.aesKey.length === 16 && descriptor.size > 0 && descriptor.size <= 2 * 1024 * 1024 * 1024, '媒体参数无效')
  const expected = (Math.floor(descriptor.size / 16) + 1) * 16, chunk = descriptor.filetype === 7 || descriptor.size > 25 * 1024 * 1024 ? 512 * 1024 : 65536
  const temporary = `${destination}.${randomUUID()}.part`
  await fs.mkdir(dirname(destination), { recursive: true, mode: 0o700 })
  const stat = await fs.statfs(dirname(destination)); requireValue(stat.bavail * stat.bsize > descriptor.size + 32 * 1024 * 1024, '磁盘可用空间不足')
  const handle = await fs.open(temporary, 'wx', 0o600), decipher = createDecipheriv('aes-128-ecb', descriptor.aesKey, null)
  const md5 = createHash('md5'), sha = createHash('sha256'); let position = 0, written = 0, representation = '', serverMd5 = '', serverSize = 0
  const emit = async (data: Buffer) => { if (!data.length) return; let offset = 0; while (offset < data.length) { const result = await handle.write(data, offset, data.length - offset); requireValue(result.bytesWritten > 0, '媒体文件写入失败'); offset += result.bytesWritten }; written += data.length; md5.update(data); sha.update(data) }
  try {
    const deadline = Date.now() + 2 * 60 * 60 * 1000
    for (let seq = 1; position < expected; seq++) {
      requireValue(!signal?.aborted, '任务已暂停'); requireValue(Date.now() < deadline, '媒体下载超时')
      const end = Math.min(position + chunk, expected) - 1
      const fields = { ver: route.version, weixinnum: route.uin, clientversion: route.clientVersion, clientostype: route.clientOs, authkey: route.auth, seq, nettype: 1, acceptdupack: 1, safeproto: 1, filetype: descriptor.filetype, wxchattype: 0, lastretcode: 0, ipseq: 0, largesvideo: 0, sourceflag: 0, wxautostart: 0, downpicformat: 1, wxmsgflag: '', fileid: descriptor.fileId, rangestart: position, rangeend: end }
      const reply = await post(route, descriptor.filetype === 7 ? '/downloadbig' : '/download', fields, signal)
      const code = integer(reply, 'retcode')
      if (code) throw new TransferError('cdn_rejected', `微信 CDN 返回 ${code}，文件可能已过期或登录状态已失效`)
      const block = reply.filedata
      requireValue(integer(reply, 'seq') === seq && integer(reply, 'rangestart') === position && integer(reply, 'totalsize') === expected && block?.length === end - position + 1 && integer(reply, 'rangeend') === position + block.length - 1, 'CDN 分块响应不一致，已丢弃未校验文件')
      const rep = ['substituteftype', 'rsppicformat'].map(k => reply[k]?.toString() || '').join(':')
      requireValue(!representation || rep === representation, 'CDN 下载途中变更媒体格式'); representation = rep
      if (reply.substituteftype) requireValue([0, descriptor.filetype].includes(integer(reply, 'substituteftype')), 'CDN 返回了替代文件，无法作为原媒体')
      if (reply.rawfilesize) { const size = integer(reply, 'rawfilesize'); requireValue(size === descriptor.size && (!serverSize || size === serverSize), 'CDN 原文件大小不匹配'); serverSize = size }
      if (reply.rawfilemd5) { const value = reply.rawfilemd5.toString('ascii').toLowerCase(); requireValue(/^[0-9a-f]{32}$/.test(value) && (!serverMd5 || value === serverMd5) && (!descriptor.md5 || value === descriptor.md5), 'CDN 原文件摘要不匹配'); serverMd5 = value }
      if (descriptor.filetype === 7) requireValue(serverMd5 && serverSize && integer(reply, 'ver') === 0 && integer(reply, 'videoformat') === 0, '大文件响应缺少完整性信息')
      await emit(decipher.update(block)); position += block.length; options.progress?.(position, expected)
    }
    await emit(decipher.final())
    const checksum = md5.digest('hex'), sha256 = sha.digest('hex')
    requireValue(written === descriptor.size && (!descriptor.md5 || checksum === descriptor.md5) && (!serverMd5 || checksum === serverMd5), '媒体解密后的大小或摘要校验失败')
    requireValue(descriptor.md5 || serverMd5, '媒体缺少来源摘要，无法确认完整性')
    await handle.sync(); await handle.close()
    await commitVerifiedMedia(temporary, destination, written, sha256, signal)
    return { path: destination, bytes: written, md5: checksum, sha256, variant: descriptor.variant }
  } finally { await handle.close().catch(() => {}); await fs.rm(temporary, { force: true }).catch(() => {}) }
}
