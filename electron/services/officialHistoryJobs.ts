import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { OfficialHistoryProvider, authenticatedArticleFetch, exportHistoryArticle, validBiz, type HistoryCredentials, type HistoryItem } from './officialHistoryCore'
import { atomicFile, csvCell, jobDirectory, requireValue, sleepTransfer, TransferError, type TransferFetch } from './rebuildTransferCommon'

export type HistoryJob = { id: string; biz: string; name: string; root: string; state: string; offset: number; pages: number; indexed: number; exported: number; failed: number; mediaErrors: number; historyComplete: boolean; error: string; createdAt: number; intervalHours: number; nextRun: number }
export class OfficialHistoryJobs {
  private db: DatabaseSync
  private running = new Map<string, AbortController>()
  constructor(private profile: string, private fetch: TransferFetch, private credentials: (biz: string) => Promise<HistoryCredentials | undefined>, private intervalMs = 3000) {
    mkdirSync(profile, { recursive: true })
    this.db = new DatabaseSync(join(profile, 'official-history.sqlite'))
    this.db.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY, json TEXT NOT NULL); CREATE TABLE IF NOT EXISTS articles(job TEXT NOT NULL, url TEXT NOT NULL, item TEXT NOT NULL, state TEXT NOT NULL DEFAULT \'pending\', error TEXT NOT NULL DEFAULT \'\', assets INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(job,url)); CREATE TABLE IF NOT EXISTS pages(job TEXT NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(job,fingerprint));')
    for (const job of this.list()) if (['indexing', 'exporting'].includes(job.state)) this.save({ ...job, state: 'paused', error: '应用已关闭，可继续任务' })
  }
  list(): HistoryJob[] { return (this.db.prepare('SELECT json FROM jobs ORDER BY rowid DESC').all() as { json: string }[]).map(row => JSON.parse(row.json)) }
  get(id: string): HistoryJob { const row = this.db.prepare('SELECT json FROM jobs WHERE id=?').get(id) as { json: string } | undefined; requireValue(row, '找不到导出任务'); return JSON.parse(row.json) }
  private save(job: HistoryJob) { this.db.prepare('INSERT INTO jobs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json').run(job.id, JSON.stringify(job)) }
  create(biz: string, name: string, outputRoot: string, intervalHours = 0) {
    validBiz(biz); requireValue(name.length <= 200 && Number.isInteger(intervalHours) && intervalHours >= 0 && intervalHours <= 8760, '导出设置无效')
    const id = randomUUID(), job: HistoryJob = { id, biz, name, root: jobDirectory(outputRoot, '公众号', id), state: 'pending', offset: 0, pages: 0, indexed: 0, exported: 0, failed: 0, mediaErrors: 0, historyComplete: false, error: '', createdAt: Date.now(), intervalHours, nextRun: 0 }
    this.save(job); return job
  }
  pause(id: string) { this.running.get(id)?.abort(); const job = this.get(id); if (!this.running.has(id)) this.save({ ...job, state: 'paused' }); return this.get(id) }
  stopAll() { for (const controller of this.running.values()) controller.abort() }
  isRunning(id: string) { return this.running.has(id) }
  async run(id: string, scheduled = false) {
    requireValue(!this.running.has(id), '任务正在运行')
    let job = this.get(id)
    const controller = new AbortController(), signal = controller.signal; this.running.set(id, controller)
    try {
      const credentials = await this.credentials(job.biz)
      if (!credentials) throw new TransferError('auth_required', '请在微信中打开该公众号历史页面，然后点击连接')
      if (scheduled) { job = { ...job, offset: 0, pages: 0, historyComplete: false }; this.db.prepare('DELETE FROM pages WHERE job=?').run(id) }
      this.db.prepare("UPDATE articles SET state='pending',error='' WHERE job=? AND (state='failed' OR assets>0)").run(id)
      job.state = 'indexing'; job.error = ''; this.save(job)
      const provider = new OfficialHistoryProvider(this.fetch)
      while (!job.historyComplete) {
        if (signal.aborted) throw new TransferError('cancelled', '任务已暂停')
        const page = await provider.page(job.biz, credentials, job.offset, signal)
        requireValue(!this.db.prepare('SELECT 1 FROM pages WHERE job=? AND fingerprint=?').get(id, page.fingerprint) || !page.more, '微信返回重复分页，进度已保留')
        this.db.exec('BEGIN IMMEDIATE')
        try {
          for (const item of page.items) this.db.prepare('INSERT OR IGNORE INTO articles(job,url,item) VALUES(?,?,?)').run(id, item.url, JSON.stringify(item))
          this.db.prepare('INSERT OR IGNORE INTO pages VALUES(?,?)').run(id, page.fingerprint)
          job.offset = page.nextOffset; job.pages++; job.historyComplete = !page.more
          job.indexed = Number((this.db.prepare('SELECT COUNT(*) AS n FROM articles WHERE job=?').get(id) as { n: number }).n)
          this.save(job); this.db.exec('COMMIT')
        } catch (error) { this.db.exec('ROLLBACK'); throw error }
        if (page.more) await sleepTransfer(this.intervalMs, signal)
      }
      job.state = 'exporting'; this.save(job)
      while (true) {
        const row = this.db.prepare("SELECT url,item FROM articles WHERE job=? AND state='pending' ORDER BY rowid LIMIT 1").get(id) as { url: string; item: string } | undefined
        if (!row) break
        if (signal.aborted) throw new TransferError('cancelled', '任务已暂停')
        try {
          const result = await exportHistoryArticle(JSON.parse(row.item), job.root, authenticatedArticleFetch(this.fetch, credentials), signal)
          this.db.prepare("UPDATE articles SET state='exported',error='',assets=? WHERE job=? AND url=?").run(result.assetErrors, id, row.url)
        } catch (error) {
          if (signal.aborted) throw new TransferError('cancelled', '任务已暂停')
          // Remote response bodies/URLs are deliberately excluded from diagnostics.
          const message = error instanceof TransferError ? error.message : '文章导出失败，可稍后继续重试'
          this.db.prepare("UPDATE articles SET state='failed',error=? WHERE job=? AND url=?").run(message, id, row.url)
        }
        this.counts(job); this.save(job); await sleepTransfer(this.intervalMs, signal)
      }
      this.counts(job)
      job.state = job.failed || job.mediaErrors ? 'completed_with_errors' : 'completed'
      job.nextRun = job.intervalHours ? Date.now() + job.intervalHours * 3600000 : 0
      this.save(job); await this.writeIndex(job)
    } catch (error) {
      job = this.get(id); this.counts(job)
      job.state = signal.aborted || error instanceof TransferError && error.code === 'cancelled' ? 'paused' : error instanceof TransferError && error.code === 'auth_required' ? 'needs_login' : 'error'
      job.error = error instanceof TransferError ? error.message : '导出失败，进度已保留，可稍后继续'
      this.save(job); await this.writeIndex(job).catch(() => {})
    } finally { this.running.delete(id) }
    return this.get(id)
  }
  private counts(job: HistoryJob) {
    const rows = this.db.prepare('SELECT state,COUNT(*) AS n,SUM(assets) AS assets FROM articles WHERE job=? GROUP BY state').all(job.id) as { state: string; n: number; assets: number }[]
    job.exported = rows.find(r => r.state === 'exported')?.n || 0; job.failed = rows.find(r => r.state === 'failed')?.n || 0; job.mediaErrors = rows.reduce((n, r) => n + (r.assets || 0), 0)
  }
  async writeIndex(job: HistoryJob) {
    const rows = this.db.prepare('SELECT item,state,error,assets FROM articles WHERE job=? ORDER BY rowid').all(job.id) as { item: string; state: string; error: string; assets: number }[]
    const items = rows.map(row => ({ ...(JSON.parse(row.item) as HistoryItem), state: row.state, error: row.error, mediaErrors: row.assets }))
    await atomicFile(join(job.root, 'index.json'), JSON.stringify({ account: { name: job.name, biz: job.biz }, historyComplete: job.historyComplete, pages: job.pages, nextOffset: job.offset, state: job.state, articles: items }, null, 2))
    await atomicFile(join(job.root, 'index.csv'), '\uFEFF' + [['标题', '发布时间', '作者', '链接', '状态', '错误', '缺失媒体'], ...items.map(item => [item.title, new Date(item.publishedAt * 1000).toISOString(), item.author, item.url, item.state, item.error, item.mediaErrors])].map(row => row.map(csvCell).join(',')).join('\r\n'))
  }
  close() { requireValue(!this.running.size, '请等待任务暂停后关闭'); this.db.close() }
}
