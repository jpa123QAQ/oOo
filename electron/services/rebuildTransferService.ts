import { app, dialog, net, safeStorage, shell } from 'electron'
import { promises as fs, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ConfigService } from './config'
import { chatService } from './chatService'
import { OfficialHistoryJobs } from './officialHistoryJobs'
import { captureHistoryCredentials, officialTarget, OfficialHistoryProvider, profileUrl, validBiz, type HistoryCredentials } from './officialHistoryCore'
import { atomicFile, contained, digest, publicArticleUrl, requireValue, safeAssetUrl, TransferError, type TransferFetch } from './rebuildTransferCommon'
import { downloadEncryptedMedia, mediaDescriptors, parseCachedRoutes } from './encryptedMediaCore'
import { recoveredRoot, registerRecoveredMedia } from './recoveredMedia'

const transferFetch: TransferFetch = async (url, options) => {
  const target = new URL(url)
  requireValue(target.protocol === 'https:' && !target.port && !target.username && !target.password && (target.hostname === 'mp.weixin.qq.com' || safeAssetUrl(url)), '请求地址不受支持')
  if (options.headers && Object.keys(options.headers).some(k => /cookie|authorization/i.test(k))) requireValue(target.hostname === 'mp.weixin.qq.com', '登录信息只能用于微信公众平台')
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(30000)]) : AbortSignal.timeout(30000)
  // Manual redirects prevent credentials from following a remote redirect.
  const response = await net.fetch(url, { headers: options.headers, credentials: 'omit', redirect: 'manual', signal })
  const chunks: Buffer[] = []; let total = 0
  if (response.body) {
    const reader = response.body.getReader()
    try { while (true) { const { done, value } = await reader.read(); if (done) break; total += value.length; requireValue(total <= options.maxBytes, '微信响应超过大小限制'); chunks.push(Buffer.from(value)) } }
    finally { await reader.cancel().catch(() => {}); reader.releaseLock() }
  }
  return { status: response.status, body: Buffer.concat(chunks), headers: Object.fromEntries(response.headers) }
}
type MediaJob = { id: string; scope: string; conversation: string; state: string; scanned: number; recovered: number; failed: number; skipped: number; bytes: number; totalBytes: number; error: string; current: string; createdAt: number }

export class RebuildTransferService {
  private root = join(app.getPath('userData'), 'transfers')
  private cfg = new ConfigService()
  private history: OfficialHistoryJobs
  private mediaDb: DatabaseSync
  private mediaRunning = new Map<string, AbortController>()
  private credentialMemory = new Map<string, HistoryCredentials>()
  private outputRoots = new Set<string>()
  private busyConnect = false
  private clientVersion?: number
  private schedule: ReturnType<typeof setInterval>
  constructor() {
    mkdirSync(this.root, { recursive: true })
    this.history = new OfficialHistoryJobs(this.root, transferFetch, biz => this.readCredentials(biz))
    this.mediaDb = new DatabaseSync(join(this.root, 'media.sqlite'))
    this.mediaDb.exec('CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS results(job TEXT,item TEXT,state TEXT,error TEXT,path TEXT,PRIMARY KEY(job,item));')
    for (const row of this.mediaDb.prepare('SELECT json FROM jobs').all() as { json: string }[]) { const job = JSON.parse(row.json) as MediaJob; if (job.state === 'running') this.saveMedia({ ...job, state: 'paused', error: '应用已关闭，可以继续补齐' }) }
    this.schedule = setInterval(() => {
      if (this.history.list().some(job => this.history.isRunning(job.id))) return
      const job = this.history.list().find(job => job.intervalHours && job.nextRun && job.nextRun <= Date.now() && ['completed', 'completed_with_errors'].includes(job.state))
      if (job) void this.history.run(job.id, true).catch(() => {})
    }, 60000)
    this.schedule.unref()
  }
  private scope() { return `${this.cfg.get('dbPath')}\0${this.cfg.get('myAccountId')}` }
  private credentialPath(biz: string) { return join(this.root, `${digest(biz)}.credential`) }
  private async readCredentials(biz: string) {
    if (this.credentialMemory.has(biz)) return this.credentialMemory.get(biz)
    try { if (!safeStorage.isEncryptionAvailable()) return; const fields = JSON.parse(safeStorage.decryptString(await fs.readFile(this.credentialPath(biz)))); this.credentialMemory.set(biz, fields); return fields as HistoryCredentials } catch { return }
  }
  async chooseDirectory() {
    const result = await dialog.showOpenDialog({ title: '选择公众号文章保存目录', properties: ['openDirectory', 'createDirectory'] })
    if (result.canceled || !result.filePaths[0]) return { success: false }
    const root = await fs.realpath(result.filePaths[0]); this.outputRoots.add(root); return { success: true, path: root }
  }
  async connectHistory(target: string) {
    requireValue(!this.busyConnect, '正在连接，请稍候'); this.busyConnect = true
    try {
      requireValue(typeof target === 'string' && target.length <= 4096, '请输入公众号文章链接或公众号标识')
      let biz = target.trim(), name = biz
      if (['共产党员', 'gcdyweixin', officialTarget.biz].includes(biz)) { biz = officialTarget.biz; name = officialTarget.name }
      else if (/^https?:/.test(biz)) {
        const url = publicArticleUrl(biz), direct = new URL(url).searchParams.get('__biz')
        if (direct) biz = direct
        else {
          const response = await transferFetch(url, { maxBytes: 16 * 1024 * 1024 })
          requireValue(response.status === 200, '文章暂时无法打开')
          const html = response.body.toString('utf8')
          biz = html.match(/\b(?:biz|__biz)\s*=\s*["'](?:["']\s*\|\|\s*["'])?([A-Za-z0-9+/=]{8,128})["']/)?.[1] || ''
        }
        name = '公众号'
      }
      validBiz(biz)
      const roots = [join(app.getPath('appData'), 'Tencent/xwechat'), join(app.getPath('appData'), 'Tencent/WeChat')]
      const capture = await captureHistoryCredentials(biz, roots), saved = await this.readCredentials(biz), provider = new OfficialHistoryProvider(transferFetch)
      for (const candidate of [...capture.candidates, ...(saved ? [saved] : [])]) {
        try {
          const fields = await provider.refresh(biz, candidate); await provider.page(biz, fields, 0)
          this.credentialMemory.set(biz, fields)
          if (safeStorage.isEncryptionAvailable()) await atomicFile(this.credentialPath(biz), safeStorage.encryptString(JSON.stringify(fields)))
          return { success: true, connected: true, biz, name, homeUrl: profileUrl(biz), scan: capture.summary }
        } catch { /* Validate candidates without exposing their fields. */ }
      }
      return { success: true, connected: false, biz, name, homeUrl: profileUrl(biz), scan: capture.summary, error: '请在微信内打开此公众号的任意一篇文章并保持打开，再点击连接。无需提供密码或密钥。' }
    } finally { this.busyConnect = false }
  }
  historyList() { return this.history.list() }
  startHistory(biz: string, name: string, outputRoot: string, intervalHours = 0) {
    requireValue(this.outputRoots.has(outputRoot), '请先选择保存目录')
    requireValue(!this.history.list().some(job => this.history.isRunning(job.id)), '请先暂停当前公众号任务')
    const job = this.history.create(biz, name, outputRoot, intervalHours)
    void this.history.run(job.id).catch(() => {}); return job
  }
  resumeHistory(id: string) { const job = this.history.get(id); requireValue(!this.history.list().some(other => other.id !== id && this.history.isRunning(other.id)), '请先暂停当前公众号任务'); if (!this.history.isRunning(id)) void this.history.run(id).catch(() => {}); return job }
  pauseHistory(id: string) { return this.history.pause(id) }
  async openHistory(id: string) { const job = this.history.get(id); await fs.mkdir(job.root, { recursive: true }); return shell.openPath(job.root) }
  async disconnectHistory(biz: string) { validBiz(biz); for (const job of this.history.list().filter(j => j.biz === biz)) this.history.pause(job.id); this.credentialMemory.delete(biz); await fs.rm(this.credentialPath(biz), { force: true }); return { success: true } }

  mediaList(): MediaJob[] { return (this.mediaDb.prepare('SELECT json FROM jobs ORDER BY rowid DESC').all() as { json: string }[]).map(r => JSON.parse(r.json)).filter(j => j.scope === this.scope()).map(j => ({ ...j, scope: '' })) }
  private getMedia(id: string): MediaJob { const row = this.mediaDb.prepare('SELECT json FROM jobs WHERE id=?').get(id) as { json: string } | undefined; requireValue(row, '补齐任务不存在'); const job = JSON.parse(row.json); requireValue(job.scope === this.scope(), '账号已切换，无法继续原账号任务'); return job }
  private saveMedia(job: MediaJob) { this.mediaDb.prepare('INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(job.id, JSON.stringify(job)) }
  startMedia(conversation: string) {
    requireValue(typeof conversation === 'string' && conversation.length > 0 && conversation.length < 256 && this.cfg.get('myAccountId'), '请先连接微信并选择会话')
    requireValue(!this.mediaRunning.size, '请等待当前媒体补齐任务结束')
    const job: MediaJob = { id: randomUUID(), scope: this.scope(), conversation, state: 'pending', scanned: 0, recovered: 0, failed: 0, skipped: 0, bytes: 0, totalBytes: 0, current: '', error: '', createdAt: Date.now() }
    this.saveMedia(job); void this.runMedia(job.id).catch(() => {}); return { ...job, scope: '' }
  }
  pauseMedia(id: string) { this.getMedia(id); this.mediaRunning.get(id)?.abort(); return { success: true } }
  resumeMedia(id: string) { const job = this.getMedia(id); if (!this.mediaRunning.has(id)) { requireValue(!this.mediaRunning.size, '已有补齐任务运行'); void this.runMedia(id).catch(() => {}) }; return { ...job, scope: '' } }
  async openMedia(id: string) { const job = this.getMedia(id), root = recoveredRoot(job.scope); await fs.mkdir(root, { recursive: true }); return shell.openPath(root) }
  private async route(filetype: number) {
    const names = [...new Set([String(this.cfg.get('myAccountId')), this.cfg.getMyAccountIdCleaned()])], keyValue = this.cfg.getImageKeysForCurrentAccountId().aesKey
    // Config may store the 16 ASCII key bytes directly or as 32 hexadecimal characters.
    const imageKey = /^[a-f0-9]{32}$/i.test(keyValue) ? Buffer.from(keyValue, 'hex').toString('ascii') : keyValue
    let clientVersion = 0
    for (const fields of this.credentialMemory.values()) if (/^[a-f0-9]{8}$/i.test(fields.clientversion || '')) clientVersion = parseInt(fields.clientversion, 16)
    if (!clientVersion && !this.clientVersion && process.platform === 'win32') {
      // Verified against the WeChat 4.1.15.56 SubscriptionProfile URL on the test PC.
      // Do not infer the wire version from an arbitrary four-part product version.
      try {
        const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "(Get-Item -LiteralPath (Join-Path ${env:ProgramFiles(x86)} 'Tencent\\Weixin\\Weixin.exe')).VersionInfo.ProductVersion"], { windowsHide: true, timeout: 5000, maxBuffer: 4096 })
        if (stdout.trim() === '4.1.15.56') this.clientVersion = 0xf2541f38
      } catch { /* Another client build needs its own observed wire version. */ }
    }
    clientVersion ||= this.clientVersion || 0
    const root = join(app.getPath('appData'), 'Tencent/xwechat'), candidates = (await fs.readdir(root, { withFileTypes: true })).filter(e => e.isDirectory() && !e.isSymbolicLink() && /^net(?:_\d+)?$/.test(e.name))
    let result
    const snapshots = await Promise.all(candidates.map(async entry => { const path = join(root, entry.name, 'cdncomm/cdninfo_new.cache'); return { path, stat: await fs.lstat(path).catch(() => undefined) } }))
    snapshots.sort((a, b) => (b.stat?.mtimeMs || 0) - (a.stat?.mtimeMs || 0))
    for (const { path, stat } of snapshots) {
      try {
        requireValue(stat && stat.isFile() && !stat.isSymbolicLink() && stat.size <= 512 * 1024, 'CDN 缓存无效')
        const route = parseCachedRoutes(await fs.readFile(path), names, imageKey, filetype, clientVersion)
        // Same-account stale cache slots are common after relogin. Use only the
        // newest identity-bound cache, never combine its credentials with another.
        result = route; break
      } catch { /* Other account/old slot; no credentials enter diagnostics. */ }
    }
    requireValue(result, clientVersion ? '尚未找到与当前账号匹配的微信 CDN 缓存，请确认图片密钥和登录状态' : '尚未读取客户端协议版本，请先在微信内打开公众号页面并连接')
    return result
  }
  private async runMedia(id: string) {
    let job = this.getMedia(id); const controller = new AbortController(); this.mediaRunning.set(id, controller)
    const signal = controller.signal, root = recoveredRoot(job.scope)
    try {
      job.state = 'running'; job.error = ''; job.scanned = 0; job.skipped = 0; job.failed = 0; this.saveMedia(job)
      let offset = 0
      while (true) {
        requireValue(!signal.aborted && job.scope === this.scope(), '任务已暂停或微信账号已切换')
        const batch = await chatService.getMessages(job.conversation, offset, 200, 0, 0, true)
        requireValue(batch.success && batch.messages, '无法读取会话消息，请先连接微信数据库')
        requireValue(job.scope === this.scope(), '微信账号已切换，停止原账号下载')
        for (const message of batch.messages) {
          job.scanned++
          const xml = message.rawContent || message.content || ''
          const type = message.localType & 0xffffffff
          if (![3, 43, 49].includes(type) || type === 49 && !/<type>\s*6\s*<\/type>/.test(xml)) continue
          let descriptors
          try { descriptors = mediaDescriptors(xml) } catch { job.failed++; continue }
          if (!descriptors.length) { job.skipped++; continue }
          if (type === 3 && !descriptors.some(d => d.kind === 'image')) job.skipped++
          if (type === 3 && /<live>/i.test(xml) && !descriptors.some(d => d.kind === 'live')) job.skipped++
          for (const descriptor of descriptors) {
            const item = digest(`${message.localId}:${message.createTime}:${descriptor.kind}:${descriptor.fileId}`)
            const existing = this.mediaDb.prepare("SELECT path FROM results WHERE job=? AND item=? AND state='completed'").get(id, item) as { path: string } | undefined
            if (existing && await fs.stat(existing.path).then(() => true, () => false)) continue
            try {
              requireValue(!signal.aborted && job.scope === this.scope(), '任务已暂停或微信账号已切换')
              job.current = `${message.localId} · ${descriptor.variant}`
              const route = await this.route(descriptor.filetype)
              const suffix = descriptor.kind === 'video' || descriptor.kind === 'live' ? '.mp4' : descriptor.kind === 'image' ? '.image' : '.bin'
              const destination = contained(root, `${descriptor.md5 || item}-${descriptor.kind}${suffix}`)
              const result = await downloadEncryptedMedia(route, descriptor, destination, { signal, progress: (bytes, total) => { requireValue(job.scope === this.scope(), '微信账号已切换'); job.bytes = bytes; job.totalBytes = total; this.saveMedia(job) } })
              requireValue(job.scope === this.scope(), '微信账号已切换')
              this.mediaDb.prepare("INSERT OR REPLACE INTO results VALUES(?,?,'completed','',?)").run(id, item, result.path)
              await registerRecoveredMedia(job.scope, descriptor.kind === 'live' ? 'video' : descriptor.kind, result.md5, result.path)
              job.recovered++
            } catch (error) {
              if (signal.aborted || job.scope !== this.scope()) throw error
              job.failed++; this.mediaDb.prepare("INSERT OR REPLACE INTO results VALUES(?,?,'failed',?,'')").run(id, item, error instanceof TransferError ? error.message : '媒体下载或解密失败')
              job.error = error instanceof TransferError ? error.message : '媒体下载或解密失败'
            } finally { descriptor.aesKey.fill(0); this.saveMedia(job) }
          }
        }
        this.saveMedia(job)
        if (!batch.hasMore) break
        const next = batch.nextOffset ?? offset + batch.messages.length
        requireValue(next > offset && batch.messages.length > 0, '会话分页停止前进，无法确认扫描完整'); offset = next
      }
      job.state = job.failed || job.skipped ? 'completed_with_errors' : 'completed'; job.current = ''
      await atomicFile(join(root, `report-${id}.json`), JSON.stringify({ conversation: job.conversation, scanned: job.scanned, recovered: job.recovered, failed: job.failed, skipped: job.skipped, state: job.state, files: this.mediaDb.prepare('SELECT state,error,path FROM results WHERE job=?').all(id) }, null, 2))
    } catch (error) { job.state = signal.aborted || job.scope !== this.scope() ? 'paused' : 'error'; job.error = error instanceof TransferError ? error.message : '媒体补齐失败，进度已保留' }
    finally { try { this.saveMedia(job) } finally { this.mediaRunning.delete(id) } }
  }
  stopAll() { clearInterval(this.schedule); this.history.stopAll(); for (const control of this.mediaRunning.values()) control.abort() }
}
let service: RebuildTransferService | undefined
export const getRebuildTransfers = () => service ||= new RebuildTransferService()
app.on('before-quit', () => service?.stopAll())
