/** Independent database backend. Source databases stay read-only; edits affect
 * the private snapshot and have a durable original-row journal for recovery.
 */
import { createHash, randomUUID } from 'node:crypto'
import type { EventEmitter } from 'node:events'
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readSync, readdirSync, realpathSync, statSync, renameSync, unlinkSync, rmSync, watch, type FSWatcher } from 'node:fs'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { backup, DatabaseSync, constants } from 'node:sqlite'
import { deserialize, serialize } from 'node:v8'
import { createOpenDatabaseSnapshot, verifyOpenDatabaseKey } from './openDatabaseSnapshot'
import { loadDatabaseKeyring, type DatabaseKeyring } from './databaseKeyring'
import { ProtectionDatabase } from './protectionDatabase'
import { installRevokeRules, revokeRuleNames, materializeRecalledMessages } from './revokeProtection'
import { parseSnapshotRecord } from './snapshotSns'
import { createActivityIndex } from './snsActivity'
import type { FriendActivityQuery } from '../../shared/snsActivity'
import { snapshotMediaIdentifiers } from './snapshotMessageContent'
import { SnapshotDualStats } from './snapshotDualStats'
import { SnapshotFootprint, type FootprintOptions } from './snapshotFootprint'
import { readSnapshotGroups, type SnapshotGroup } from './snapshotGroups'
import { WECHAT_PINNED_CONTACT_FLAG } from '../../shared/chatSessionOrder'

type Row = Record<string, any>
type Entry = { source: string; relative: string; cached: string; db?: DatabaseSync; detached?: boolean; readers?: number; senderTable?: string | null; senderNames?: Map<string, string | null> }
type Table = { entry: Entry; name: string }
type MessageCatalog = Map<Entry, { db: DatabaseSync; names: Map<string, string> }>
type Cursor = { sources: Array<{ iterator: Iterator<Row>; next: IteratorResult<Row>; table: Table }>; ascending: boolean; batch: number; projection: string }
const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"'
const hash = (value: string) => createHash('sha256').update(value).digest('hex')
const md5 = (value: string) => createHash('md5').update(value).digest('hex')
const normalize = (value: any): any => typeof value === 'bigint' ? (value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER) ? Number(value) : value.toString()) : value instanceof Uint8Array ? Buffer.from(value) : value
const cleanRow = (row: Row): Row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, normalize(value)]))
const SNAPSHOT_MONITOR_POLL_MS = 1000
const SNAPSHOT_MONITOR_BATCH_MS = 40
const watchedDatabase = /^(session|contact|message_\d+|sns|sns_timeline)\.db$/i
function integer(value: number, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error('查询参数超出有效范围')
  return value
}

export class OpenWcdbCore {
  private userDataPath = ''
  private resourcesPath = ''
  private snsCache?: { activity?: ReturnType<typeof createActivityIndex>; fingerprint: string; records: ReturnType<typeof parseSnapshotRecord>[]; posts: ReturnType<typeof parseSnapshotRecord>['post'][]; skipped: number }
  private groupCache?: { fingerprint: string; groups: Map<string, SnapshotGroup> }
  private exportDirectory?: string
  constructor(private readonly exportSnapshot = false) {}

  private root = ''
  private directory = ''
  private validationCache = ''
  private key?: Buffer
  private keyring: DatabaseKeyring = Object.create(null)
  private entries: Entry[] = []
  private state?: DatabaseSync
  private error: string | null = null
  private connected = false
  private myAccountId = ''
  private cursorSequence = 0
  private mutationRevision = 0
  private cursors = new Map<number, Cursor>()
  private cursorViews = new Map<string, { entry: Entry; references: number }>()
  private stopMonitor?: () => void

  setPaths(resourcesPath: string, userDataPath: string): void { this.resourcesPath = resourcesPath; this.userDataPath = userDataPath }
  setMyAccountId(accountId: string): void { this.myAccountId = String(accountId || '') }
  isConnected(): boolean { return this.connected }
  isReady(): boolean { return this.connected }
  getLastInitError(): string | null { return this.error }
  setMonitor(callback: (type: string, json: string) => void): boolean {
    this.stopMonitor?.()
    this.stopMonitor = undefined
    if (!this.connected) return false

    const monitorEntries = () => this.entries.filter(entry => watchedDatabase.test(basename(entry.source)))
    const previous = new Map<string, string>()
    for (const entry of monitorEntries()) {
      try { previous.set(entry.source, this.fingerprint(entry)) } catch { /* Retry a rotating WAL on the first check. */ }
    }
    const watchers = new Map<string, FSWatcher>()
    let settled = new Set<string>()
    let batch: ReturnType<typeof setTimeout> | undefined
    let discover = false, stopped = false, ticks = 0

    const scan = (poll: boolean) => {
      if (stopped) return
      const changes = new Set<string>()
      for (const entry of monitorEntries()) {
        try {
          const fingerprint = this.fingerprint(entry)
          if (fingerprint !== previous.get(entry.source)) {
            changes.add(basename(entry.source).toLowerCase())
            previous.set(entry.source, fingerprint)
          }
        } catch { /* A file can rotate between stat calls. Keep the old revision and retry. */ }
      }
      // Recheck once after a write event that may have arrived before commit.
      const notify = new Set([...changes, ...(poll ? settled : [])])
      settled = new Set([...(poll ? [] : settled), ...changes])
      const sessionChanged = notify.has('session.db') || notify.has('contact.db')
      const messageChanged = [...notify].some(name => /^message_/i.test(name))
      const source = 'open-snapshot'
      if (sessionChanged || messageChanged) {
        callback('update', JSON.stringify({ table: 'Session', sessionChanged, messageChanged, source, pollIntervalMs: SNAPSHOT_MONITOR_POLL_MS }))
      }
      if (notify.has('sns.db') || notify.has('sns_timeline.db')) {
        callback('update', JSON.stringify({ table: 'SnsTimeLine', snsChanged: true, source, pollIntervalMs: SNAPSHOT_MONITOR_POLL_MS }))
      }
    }

    const addWatches = () => {
      for (const directory of new Set(monitorEntries().map(entry => dirname(entry.source)))) {
        if (watchers.has(directory)) continue
        try {
          const watcher = watch(directory, { persistent: false }, (event, file) => {
            const name = file?.replace(/-wal$/i, '')
            if (stopped || (name && !watchedDatabase.test(name))) return
            if (event === 'rename' && (!file || /\.db$/i.test(file))) discover = true
            if (!batch) batch = setTimeout(() => {
              batch = undefined
              if (discover) refreshFiles()
              scan(false)
            }, SNAPSHOT_MONITOR_BATCH_MS)
          }) as FSWatcher & EventEmitter
          watcher.on('error', () => { watcher.close(); watchers.delete(directory) })
          watchers.set(directory, watcher)
        } catch { /* Polling remains active for volumes without directory notifications. */ }
      }
    }
    const refreshFiles = () => {
      discover = false
      try {
        // Discover new shards without trusting the name or opening another account.
        this.keyring = loadDatabaseKeyring(this.userDataPath, dirname(this.root), this.key!.toString('hex'))
        const existing = new Set(this.entries.map(entry => entry.source))
        for (const source of this.files(this.root)) {
          if (existing.has(source)) continue
          const relativePath = relative(this.root, source)
          const entry = { source, relative: relativePath, cached: join(this.directory, hash(relativePath).slice(0, 32) + '.db') }
          try { verifyOpenDatabaseKey(source, this.entryKey(entry)); this.entries.push(entry) } catch { /* Await an authenticated file. */ }
        }
        addWatches()
      } catch { /* Directory may be unavailable during an account or disk transition. */ }
    }
    addWatches()
    const poll = setInterval(() => {
      if (discover || ++ticks % 5 === 0) refreshFiles()
      scan(true)
    }, SNAPSHOT_MONITOR_POLL_MS)
    poll.unref?.()
    this.stopMonitor = () => {
      stopped = true
      clearTimeout(batch)
      clearInterval(poll)
      for (const watcher of watchers.values()) watcher.close()
    }
    return true
  }
  setLogEnabled(): void {}
  setLibPath(): void {}
  getStatus() { return { backend: 'open-snapshot', sourceReadOnly: true, edits: 'private-snapshot', realtime: Boolean(this.stopMonitor), pollIntervalMs: SNAPSHOT_MONITOR_POLL_MS, unsupportedMethodsReturnFailure: true } }

  private fingerprint(entry: Entry): string {
    return [entry.source, entry.source + '-wal'].map(file => {
      const value = statSync(file, { bigint: true, throwIfNoEntry: false })
      return value ? `${value.ino}:${value.size}:${value.mtimeNs}` : '-'
    }).join('|')
  }
  private files(directory: string): string[] {
    const result: string[] = []
    const pending = [directory]
    while (pending.length) {
      const current = pending.pop()!
      for (const item of readdirSync(current, { withFileTypes: true })) {
        if (item.isSymbolicLink()) continue
        const file = join(current, item.name)
        if (item.isDirectory()) pending.push(file)
        else if (item.isFile() && /\.db$/i.test(item.name)) {
          const canonical = realpathSync(file)
          const inside = relative(directory, canonical)
          if (!inside.startsWith('..') && !isAbsolute(inside)) result.push(canonical)
        }
      }
    }
    return result.sort()
  }
  private guard(): void { if (!this.connected || !this.state || !this.key) throw new Error('独立数据库尚未连接') }
  private authorize(db: DatabaseSync): void {
    const allowed = new Set([constants.SQLITE_SELECT, constants.SQLITE_READ, constants.SQLITE_FUNCTION, constants.SQLITE_RECURSIVE])
    const pragmas = new Set(['table_info', 'table_xinfo', 'index_list', 'index_info', 'schema_version', 'user_version', 'page_size', 'page_count', 'freelist_count', 'quick_check', 'integrity_check'])
    db.setAuthorizer((code, first, second) => {
      if (code === constants.SQLITE_PRAGMA) return pragmas.has(String(first).toLowerCase()) ? constants.SQLITE_OK : constants.SQLITE_DENY
      if (code === constants.SQLITE_FUNCTION && ['load_extension', 'writefile', 'readfile'].includes(String(second || first).toLowerCase())) return constants.SQLITE_DENY
      return allowed.has(code) ? constants.SQLITE_OK : constants.SQLITE_DENY
    })
  }
  private database(entry: Entry): DatabaseSync {
    this.guard()
    if ((entry.detached || this.exportDirectory) && entry.db) return entry.db
    if (existsSync(entry.cached) && lstatSync(entry.cached).isSymbolicLink()) throw new Error('快照文件不能是符号链接')
    if (entry.db) {
      const previous = this.state!.prepare('SELECT fingerprint FROM snapshots WHERE source=?').get(entry.source) as Row | undefined
      if (previous?.fingerprint === this.fingerprint(entry) || entry.readers) return entry.db
      entry.db.close(); entry.db = undefined; entry.senderNames = undefined; entry.senderTable = undefined
    }
    const hexKey = this.entryKey(entry)
    // Authenticate this file even when an older plaintext snapshot already exists.
    verifyOpenDatabaseKey(entry.source, hexKey)
    const fingerprint = this.fingerprint(entry)
    const previous = this.state!.prepare('SELECT fingerprint FROM snapshots WHERE source=?').get(entry.source) as Row | undefined
    const changed = this.state!.prepare('SELECT COUNT(*) AS count FROM originals WHERE source=?').get(entry.source) as Row
    if (this.exportDirectory) {
      // The live renderer may own a SQLite handle on the shared cache. Never
      // replace that file or advance its revision from an export worker.
      const target = join(this.exportDirectory, basename(entry.cached))
      if (Number(changed.count)) {
        if (!existsSync(entry.cached)) throw new Error('本地编辑副本不存在，请先重新打开聊天记录')
        this.refreshEditedSnapshot(entry, hexKey, target)
      } else {
        createOpenDatabaseSnapshot(entry.source, target, hexKey)
      }
      entry.cached = target
    } else if (!existsSync(entry.cached) || previous?.fingerprint !== fingerprint) {
      let last: unknown
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          if (Number(changed.count) && existsSync(entry.cached)) this.refreshEditedSnapshot(entry, hexKey)
          else createOpenDatabaseSnapshot(entry.source, entry.cached, hexKey)
          last = null; break
        } catch (error) { last = error }
      }
      if (last) throw last
      this.state!.prepare('INSERT OR REPLACE INTO snapshots(source,fingerprint) VALUES (?,?)').run(entry.source, fingerprint)
    }
    const restored=new DatabaseSync(entry.cached,{allowExtension:false})
    try{materializeRecalledMessages(restored)}finally{restored.close()}
    entry.db = new DatabaseSync(entry.cached, { readOnly: true, allowExtension: false })
    try {
      const check = entry.db.prepare('PRAGMA quick_check').get() as Row
      if (check.quick_check !== 'ok') throw new Error('快照数据库完整性检查未通过')
      this.authorize(entry.db)
      return entry.db
    } catch (error) { entry.db.close(); entry.db = undefined; throw error }
  }
  private entryKey(entry: Entry): string {
    const fd = openSync(entry.source, 'r'), salt = Buffer.alloc(16)
    try { if (readSync(fd, salt, 0, 16, 0) !== 16) throw Error('数据库头部不完整') }
    finally { closeSync(fd) }
    return this.keyring[salt.toString('hex')] || this.key!.toString('hex')
  }
  private refreshEditedSnapshot(entry: Entry, key: string, destination = entry.cached): void {
    const saved = this.state!.prepare('SELECT table_name,local_id,original FROM originals WHERE source=?').all(entry.source) as Row[]
    const old = new DatabaseSync(entry.cached, { readOnly: true, allowExtension: false })
    let patches: Array<{ table: string; id: string; key: string; row?: Row; inserted: boolean }> = []
    try { patches = saved.map(item => {
      if (item.local_id === '__session_order__') return { table: item.table_name, id: item.local_id, key: '', inserted: false }
      const original = item.original === null ? null : deserialize(item.original), key = original && Object.hasOwn(original, 'tid') ? 'tid' : 'local_id'
      const statement = old.prepare(`SELECT * FROM ${quote(item.table_name)} WHERE ${quote(key)}=?`); statement.setReadBigInts(true)
      return { table: item.table_name, id: String(original?.[key] ?? item.local_id), key, row: statement.get(original?.[key] ?? item.local_id) as Row | undefined, inserted: item.original === null }
    }) } finally { old.close() }
    // Keep the sibling filename short enough for SQLite's rollback journal.
    // Appending a UUID to the existing hash can push a valid cache path over
    // Windows' native path limit when replaying local edits.
    const temporary = join(dirname(destination), '.r-' + randomUUID().replace(/-/g, ''))
    try {
      createOpenDatabaseSnapshot(entry.source, temporary, key)
      const fresh = new DatabaseSync(temporary, { allowExtension: false })
      try {
        materializeRecalledMessages(fresh)
        fresh.exec('BEGIN IMMEDIATE')
        for (const trigger of fresh.prepare("SELECT name FROM sqlite_master WHERE type='trigger' AND name GLOB 'alpha_rebuild_*'").all()) fresh.exec(`DROP TRIGGER ${quote(String(trigger.name))}`)
        for (const patch of patches) {
          if (!patch.key) { fresh.exec(`UPDATE ${quote(patch.table)} SET sort_timestamp=last_timestamp`); continue }
          if (!patch.row) { fresh.prepare(`DELETE FROM ${quote(patch.table)} WHERE ${quote(patch.key)}=?`).run(patch.id); continue }
          if (patch.inserted && fresh.prepare(`SELECT 1 FROM ${quote(patch.table)} WHERE ${quote(patch.key)}=?`).get(patch.id)) throw Error('本地插入编号与新消息冲突，已保留原副本')
          const columns = Object.keys(patch.row)
          fresh.prepare(`INSERT OR REPLACE INTO ${quote(patch.table)} (${columns.map(quote).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(column => patch.row![column]))
        }
        fresh.exec('COMMIT')
      } catch (error) { if (fresh.isTransaction) fresh.exec('ROLLBACK'); throw error }
      finally { fresh.close() }
      renameSync(temporary, destination)
    } finally { if (existsSync(temporary)) unlinkSync(temporary) }
  }
  private query(entry: Entry, sql: string, parameters: any[] = []): Row[] {
    const statement = this.database(entry).prepare(sql)
    statement.setReadBigInts(true)
    return statement.all(...parameters).map(cleanRow)
  }
  private pick(kind: string, requested?: string | null): Entry {
    this.guard()
    if (requested) {
      const absolute = resolve(isAbsolute(requested) ? requested : join(this.root, requested))
      const found = this.entries.find(entry => entry.source.toLowerCase() === absolute.toLowerCase() || entry.relative.replace(/\\/g, '/').toLowerCase() === requested.replace(/\\/g, '/').toLowerCase())
      if (!found) throw new Error('数据库路径不属于当前账号')
      return found
    }
    const pattern = kind === 'session' ? /^session\.db$/i : kind === 'contact' ? /^contact\.db$/i : kind === 'sns' ? /^(sns|sns_timeline)\.db$/i : kind === 'message' ? /^message_\d+\.db$/i : new RegExp('^' + kind.replace(/[^a-z0-9_]/gi, '') + '\\.db$', 'i')
    const found = this.entries.find(entry => pattern.test(basename(entry.source)))
    if (!found) throw new Error(`未找到 ${kind} 数据库`)
    return found
  }
  private tableNames(entry: Entry): string[] { return this.query(entry, "SELECT name FROM sqlite_master WHERE type='table'").map(row => String(row.name)) }
  private tableFor(entry: Entry, names: string[]): string {
    const found = this.tableNames(entry).find(name => names.some(candidate => candidate.toLowerCase() === name.toLowerCase()))
    if (!found) throw new Error('数据库表结构尚未适配')
    return found
  }
  // Table names are scoped to one SQLite handle. Never keep a message or an
  // open database alive via this index. A refreshed shard gets a new handle.
  private readonly messageIndexes = new WeakMap<DatabaseSync, { schema: number; names: Map<string, string> }>()

  private messageCatalog(): MessageCatalog {
    this.guard()
    const catalog: MessageCatalog = new Map()
    for (const entry of this.entries) {
      if (!/^message_\d+\.db$/i.test(basename(entry.source))) continue
      const db = this.database(entry)
      const schema = Number(db.prepare('PRAGMA schema_version').get()?.schema_version)
      let index = this.messageIndexes.get(db)
      if (!index || index.schema !== schema) {
        const names = new Map<string, string>()
        const senders: string[] = []
        for (const row of db.prepare("SELECT name FROM sqlite_master WHERE type='table'").iterate()) {
          const name = String(row.name)
          if (/^msg_/i.test(name)) names.set(name.toLowerCase(), name)
          if (/^Name2Id(?:_|$)/i.test(name)) senders.push(name)
        }
        entry.senderTable = senders.find(name => name.toLowerCase() === 'name2id') || senders.sort().pop() || null
        entry.senderNames = undefined
        index = { schema, names }
        this.messageIndexes.set(db, index)
      }
      catalog.set(entry, { db, names: index.names })
    }
    return catalog
  }

  private messageTables(session: string, catalog?: MessageCatalog): Table[] {
    if (!session || typeof session !== 'string') throw new Error('会话标识不能为空')
    const expected = 'msg_' + md5(session)
    const result: Table[] = []
    for (const [entry, shard] of catalog ?? this.messageCatalog()) {
      const name = shard.names.get(expected)
      if (name) result.push({ entry, name })
    }
    return result
  }

  // Resolve only senders appearing on the requested page, grouped by source.
  // Row IDs are shard-local, including when one conversation spans many files.
  private primeSenders(db: DatabaseSync, entry: Entry, rows: Row[]): void {
    const table = entry.senderTable
    if (!table) return
    const cache = entry.senderNames ??= new Map()
    const missing = new Set<string>()
    for (const row of rows) {
      if (typeof row.sender_username === 'string' && row.sender_username.trim()) continue
      const id = String(row.real_sender_id ?? '').trim()
      if (!cache.has(id) && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 0x7fffffffffffffffn) missing.add(id)
    }
    const ids = Array.from(missing)
    for (let i=0; i<ids.length; i+=400) {
      const keys = ids.slice(i,i+400)
      const statement = db.prepare('SELECT rowid AS sender_id,user_name FROM ' + quote(table) +
        ' WHERE rowid IN (' + keys.map(() => '?').join(',') + ')')
      statement.setReadBigInts(true)
      const senders = statement.all(...keys)
      for (const id of keys) cache.set(id,null)
      for (const row of senders) {
        const name = typeof row.user_name === 'string' ? row.user_name.trim() : ''
        cache.set(String(row.sender_id),name || null)
      }
    }
  }

  private messageRow(row: Row, table: Table): Row {
    const result: Row = { ...cleanRow(row), _db_path: table.entry.source, _table_name: table.name }
    if (result.server_id !== null && result.server_id !== undefined && /^-\d+$/.test(String(result.server_id))) result.server_id = BigInt.asUintN(64, BigInt(result.server_id)).toString()
    // WeChat 4 stores real_sender_id, not is_send, in its message tables.
    // Resolve IDs in the originating shard: the same ID can mean a different
    // account in another message database. Never infer identity from message text.
    const sender = this.messageSender(result, table.entry)
    if (sender) {
      result.sender_username = sender
      if (this.myAccountId) result.computed_is_send = sender === this.myAccountId ? 1 : 0
    } else if (result.is_send === 0 || result.is_send === 1) {
      result.computed_is_send = result.is_send
      if (result.is_send === 1 && this.myAccountId) result.sender_username = this.myAccountId
    }
    return result
  }
  private messageSender(row: Row, entry: Entry): string | null {
    const direct = typeof row.sender_username === 'string' ? row.sender_username.trim() : ''
    if (direct) return direct
    const id = String(row.real_sender_id ?? '').trim()
    if (!/^\d{1,19}$/.test(id) || BigInt(id) <= 0n || BigInt(id) > 0x7fffffffffffffffn) return null
    entry.senderNames ||= new Map()
    if (entry.senderNames.has(id)) return entry.senderNames.get(id) || null
    if (entry.senderTable === undefined) {
      const names = this.tableNames(entry).filter(name => /^Name2Id(?:_|$)/i.test(name)).sort().reverse()
      entry.senderTable = names.find(name => name.toLowerCase() === 'name2id') || names[0] || null
    }
    const sender = entry.senderTable
      ? this.query(entry, `SELECT user_name FROM ${quote(entry.senderTable)} WHERE rowid=? LIMIT 1`, [id])[0]?.user_name
      : null
    const username = typeof sender === 'string' && sender.trim() ? sender.trim() : null
    entry.senderNames.set(id, username)
    return username
  }
  private compare(left: Row, right: Row): number {
    return Number(left.create_time || 0) - Number(right.create_time || 0) ||
      this.compareLocalIds(left, right) || String(left._db_path).localeCompare(String(right._db_path))
  }
  private compareLocalIds(left: Row, right: Row): number {
    const leftId = BigInt(left.local_id || 0)
    const rightId = BigInt(right.local_id || 0)
    return leftId < rightId ? -1 : leftId > rightId ? 1 : 0
  }

  async open(accountDir: string, hexKey: string): Promise<boolean> {
    this.close()
    try {
      if (!this.userDataPath) throw new Error('没有独立的数据目录')
      if (!/^[a-f0-9]{64}$/i.test(hexKey)) throw new Error('数据库密钥格式不正确')
      this.root = realpathSync(join(accountDir, 'db_storage'))
      this.directory = join(this.userDataPath, 'open-database', this.validationCache || hash(realpathSync(accountDir)).slice(0, 32))
      mkdirSync(this.directory, { recursive: true, mode: 0o700 })
      if (lstatSync(this.directory).isSymbolicLink()) throw new Error('快照目录不能是符号链接')
      this.key = Buffer.from(hexKey, 'hex')
      this.keyring = loadDatabaseKeyring(this.userDataPath, accountDir, hexKey)
      this.entries = this.files(this.root).map(source => ({ source, relative: relative(this.root, source), cached: join(this.directory, hash(relative(this.root, source)).slice(0, 32) + '.db') }))
      const stateFile = join(this.directory, 'state.sqlite')
      if (existsSync(stateFile) && lstatSync(stateFile).isSymbolicLink()) throw new Error('恢复日志不能是符号链接')
      this.state = new DatabaseSync(stateFile, { allowExtension: false })
      this.state.exec('PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS snapshots(source TEXT PRIMARY KEY,fingerprint TEXT NOT NULL); CREATE TABLE IF NOT EXISTS originals(source TEXT,table_name TEXT,local_id TEXT,original BLOB,PRIMARY KEY(source,table_name,local_id));')
      if (this.exportSnapshot) this.exportDirectory = mkdtempSync(join(this.userDataPath, 'export-view-'))
      this.myAccountId = basename(accountDir).replace(/_[a-z0-9]{4}$/i, '')
      this.connected = true
      const session = this.pick('session')
      verifyOpenDatabaseKey(session.source, this.entryKey(session))
      this.tableFor(session, ['SessionTable', 'session'])
      this.error = null
      return true
    } catch (error) { this.error = String(error); this.close(); return false }
  }
  async testConnection(accountDir: string, hexKey: string) {
    const probe = new OpenWcdbCore()
    probe.validationCache = 'verify-' + randomUUID()
    probe.setPaths(this.resourcesPath, this.userDataPath)
    try {
      if (!await probe.open(accountDir, hexKey)) return { success: false, error: probe.getLastInitError() }
      const result = await probe.getSessions()
      return { success: true, sessionCount: result.sessions.length, ...probe.getStatus() }
    } finally {
      probe.close()
      const target = resolve(this.userDataPath, 'open-database', probe.validationCache)
      if (dirname(target) === resolve(this.userDataPath, 'open-database') && /^verify-[a-f0-9-]{36}$/.test(basename(target))) rmSync(target, { recursive: true, force: true })
    }
  }
  close(): void {
    this.stopMonitor?.()
    this.stopMonitor = undefined
    this.snsCache = undefined
    this.groupCache = undefined
    for (const cursor of this.cursors.values()) this.releaseCursorSources(cursor.sources)
    this.cursors.clear()
    for (const entry of this.entries) { entry.db?.close(); entry.db = undefined }
    this.state?.close(); this.state = undefined
    this.key?.fill(0); this.key = undefined
    this.keyring = Object.create(null)
    this.entries = []; this.connected = false
    if (this.exportDirectory) {
      const directory = this.exportDirectory
      this.exportDirectory = undefined
      if (dirname(resolve(directory)) === resolve(this.userDataPath) && /^export-view-[a-zA-Z0-9]{6}$/.test(basename(directory))) {
        rmSync(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
      }
    }
  }
  shutdown(): void { this.close() }

  // Fresh recipient lookup for the sender. Do not read chat previews, blobs,
  // pinned flags or message counts on a keystroke. Never cache names across sends.
  async getSenderDirectory() {
    const read = (kind: 'session' | 'contact', tables: string[]) => {
      const entry = this.pick(kind)
      const table = this.tableFor(entry, tables)
      const names = kind === 'session'
        ? ['username', 'user_name', 'usrname', 'talker', 'talker_id', 'talkerid']
        : ['username', 'user_name']
      const fields = new Set([...names, 'local_type', 'localtype', 'wcdb_ct_local_type', '_error', '_info'])
      if (kind === 'contact') for (const field of ['remark', 'nick_name', 'nickname', 'alias']) fields.add(field)
      const columns = this.query(entry, `PRAGMA table_info(${quote(table)})`)
        .map(row => String(row.name)).filter(name => fields.has(name.toLowerCase()))
      if (!columns.some(name => names.includes(name.toLowerCase()))) throw Error('无法核对收件人字段')
      const selection = columns.map(name => {
        const key = name.toLowerCase()
        const canonical = key === 'localtype' ? 'localType' : key
        return name === canonical ? quote(name) : quote(name) + ' AS ' + quote(canonical)
      })
      return this.query(entry, 'SELECT ' + selection.join(',') + ' FROM ' + quote(table))
    }
    return { success: true, sessions: read('session', ['SessionTable', 'session']), contacts: read('contact', ['contact']) }
  }

  async getSessions() {
    const entry = this.pick('session')
    const table = this.tableFor(entry, ['SessionTable', 'session'])
    const sessions = this.query(entry, `SELECT * FROM ${quote(table)}`)
    const pinned = this.readPinnedContacts()
    for (const row of sessions) {
      const stored = row.is_pinned ?? row.isPinned
      row.isPinned = stored === undefined || stored === null
        ? pinned.has(String(row.username || row.user_name || ''))
        : stored === true || stored === 1 || stored === '1'
    }
    sessions.sort((a, b) => Number(b.sort_timestamp || b.last_timestamp || 0) - Number(a.sort_timestamp || a.last_timestamp || 0))
    return { success: true, sessions, ...this.getStatus() }
  }

  private readPinnedContacts(): Set<string> {
    try {
      const entry = this.pick('contact')
      const table = this.tableFor(entry, ['contact'])
      const columns = this.query(entry, `PRAGMA table_info(${quote(table)})`).map(row => String(row.name).toLowerCase())
      const username = columns.find(column => column === 'username' || column === 'user_name')
      if (username && columns.includes('flag')) {
        const rows = this.query(entry, `SELECT ${quote(username)} AS username FROM ${quote(table)} WHERE (flag & ?) != 0`, [WECHAT_PINNED_CONTACT_FLAG])
        return new Set(rows.map(row => String(row.username)))
      }
    } catch { /* Older or partial archives can omit the contact database. */ }
    return new Set()
  }

  async getEmoticonCdnUrl(dbPath: string, md5: string) {
    if (!/^[a-f0-9]{32}$/i.test(md5)) return { success: false, error: '表情标识无效' }
    const entry = this.pick('emoticon', dbPath)
    if (!/^(emoticon|emotion)\.db$/i.test(basename(entry.source))) return { success: false, error: '表情库路径无效' }
    const urls = new Set<string>()
    const tables = this.tableNames(entry).filter(name => /emoti(?:con|on)|emoji/i.test(name))
    for (const table of tables) {
      const columns = this.query(entry, `PRAGMA table_info(${quote(table)})`).map(row => String(row.name))
      const hashColumn = columns.find(name => /^(md5|emoticon_?md5|emoji_?md5|md5_?str)$/i.test(name))
      const urlColumn = columns.find(name => /^(cdn_?url|thumb_?url|url)$/i.test(name))
      if (!hashColumn || !urlColumn) continue
      const rows = this.query(entry, `SELECT DISTINCT ${quote(urlColumn)} AS url FROM ${quote(table)} WHERE ${quote(hashColumn)}=? COLLATE NOCASE LIMIT 4`, [md5])
      for (const { url } of rows) {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) urls.add(url)
      }
    }
    return { success: true, ...(urls.size === 1 ? { url: [...urls][0] } : {}) }
  }
  async execQuery(kind: string, file: string | null, sql: string, parameters: any[] = []) {
    return { success: true, rows: this.query(this.pick(kind, file), sql, parameters) }
  }
  async listTables(kind: string, file: string | null) { return { success: true, tables: this.tableNames(this.pick(kind, file)) } }
  async getTableSchema(kind: string, file: string | null, table: string) { const entry = this.pick(kind, file); return { success: true, schema: this.query(entry, "SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [table])[0]?.sql || '', columns: this.query(entry, `PRAGMA table_info(${quote(table)})`) } }
  async getMessageTableColumns(file: string, table: string) { return { success: true, columns: this.query(this.pick('message', file), `PRAGMA table_info(${quote(table)})`).map(row => String(row.name)) } }
  async getMessageTableTimeRange(file: string, table: string) { return { success: true, data: { ...this.query(this.pick('message', file), `SELECT MIN(create_time) AS first_ts,MAX(create_time) AS last_ts FROM ${quote(table)}`)[0], column: 'create_time' } } }
  async getAvailableYears(sessions: string[]) {
    const years = new Set<number>()
    const catalog = sessions.length ? this.messageCatalog() : new Map()
    for (const session of new Set(sessions)) for (const table of this.messageTables(session, catalog)) for (const row of this.query(table.entry, `SELECT DISTINCT CAST(strftime('%Y',create_time,'unixepoch','localtime') AS INTEGER) AS year FROM ${quote(table.name)} WHERE create_time>0`)) if (row.year) years.add(Number(row.year))
    return { success: true, data: [...years].sort((a, b) => b - a) }
  }
  async getAggregateStats(sessions: string[], begin = 0, end = 0) {
    integer(begin); integer(end)
    const data = { total: 0, sent: 0, received: 0, unknown: 0, firstTime: 0, lastTime: 0, typeCounts: Object.create(null) as Record<string, number>, hourly: Object.create(null) as Record<string, number>, weekday: Object.create(null) as Record<string, number>, monthly: Object.create(null) as Record<string, number>, sentDaily: Object.create(null) as Record<string, number>, idMap: {}, sessions: Object.create(null) as Record<string, { total: number; lastTime: number; sent: number; received: number; unknown: number; monthly: Record<string, number>; senders: Record<string, number> }>, daily: Object.create(null) as Record<string, number> }
    const catalog = sessions.length ? this.messageCatalog() : new Map()
    for (const session of new Set(sessions)) {
      const stats = data.sessions[session] = { total: 0, lastTime: 0, sent: 0, received: 0, unknown: 0, monthly: Object.create(null), senders: Object.create(null) }
      for (const table of this.messageTables(session, catalog)) {
        const columns = this.query(table.entry, `PRAGMA table_info(${quote(table.name)})`).map(row => String(row.name)).filter(name => ['local_id', 'local_type', 'create_time', 'real_sender_id', 'is_send', 'sender_username'].includes(name))
        const statement = this.database(table.entry).prepare(`SELECT ${columns.map(quote).join(',')} FROM ${quote(table.name)} WHERE create_time>=?${end ? ' AND create_time<=?' : ''}`); statement.setReadBigInts(true)
        table.entry.readers = (table.entry.readers || 0) + 1
        try { for (const raw of statement.iterate(...(end ? [begin, end] : [begin]))) {
          const row = this.messageRow(raw, table), date = new Date(Number(row.create_time) * 1000)
          if (!Number.isFinite(date.getTime())) continue
          data.total++; stats.total++; if (row.computed_is_send === 1) { stats.sent++; data.sent++ } else if (row.computed_is_send === 0) { stats.received++; data.received++ } else { stats.unknown++; data.unknown++ }
          const month = String(date.getMonth() + 1), day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
          stats.monthly[month] = (stats.monthly[month] || 0) + 1; data.daily[day] = (data.daily[day] || 0) + 1
          const timestamp = Number(row.create_time), type = String(row.local_type || 1), hour = String(date.getHours()), weekday = String(date.getDay()), monthKey = day.slice(0, 7)
          stats.lastTime = Math.max(stats.lastTime, timestamp); data.lastTime = Math.max(data.lastTime, timestamp); data.firstTime = data.firstTime ? Math.min(data.firstTime, timestamp) : timestamp
          data.typeCounts[type] = (data.typeCounts[type] || 0) + 1; data.hourly[hour] = (data.hourly[hour] || 0) + 1; data.weekday[weekday] = (data.weekday[weekday] || 0) + 1; data.monthly[monthKey] = (data.monthly[monthKey] || 0) + 1
          if (row.computed_is_send === 1) data.sentDaily[day] = (data.sentDaily[day] || 0) + 1
          if (row.sender_username) stats.senders[row.sender_username] = (stats.senders[row.sender_username] || 0) + 1
        } } finally { table.entry.readers!-- }
      }
    }
    return { success: true, data }
  }
  async getGroupStats(session: string, begin = 0, end = 0) { return this.getAggregateStats([session], begin, end) }
  async getMyFootprintStats(options: FootprintOptions = {}) {
    this.guard()
    const started = Date.now(), begin = options.beginTimestamp || 0, end = options.endTimestamp || 0
    integer(begin); integer(end)
    if (end && end < begin) throw Error('结束时间早于开始时间')
    if (options.myAccountId && options.myAccountId !== this.myAccountId) throw Error('足迹账号与当前连接不一致')
    for (const limit of [options.mentionLimit, options.privateLimit]) if (limit !== undefined) integer(limit)
    const automatic = options.privateSessionIds === undefined && options.groupSessionIds === undefined
    const ids = automatic ? (await this.getSessions()).sessions.map(row => String(row.username || row.user_name || '')) : [...(options.privateSessionIds || []), ...(options.groupSessionIds || [])]
    const sessions = [...new Set(ids)].filter(id => id && !id.startsWith('gh_') && id !== this.myAccountId && id !== 'filehelper' && id !== 'newsapp' && id !== 'fmessage')
    const stats = new SnapshotFootprint(this.myAccountId), dbs = new Set<string>()
    for (const session of sessions) {
      stats.start(session)
      const opened = await this.openMessageCursor(session, 1000, true, begin, end)
      try {
        let more = true
        while (more) {
          const batch = await this.fetchMessageBatch(opened.cursor)
          for (const row of batch.rows) { stats.add(row); dbs.add(row._db_path) }
          more = batch.hasMore
        }
      } finally { await this.closeMessageCursor(opened.cursor) }
    }
    return { success: true, data: stats.finish(options, dbs.size, Date.now() - started) }
  }
  async getDualReportStats(session: string, begin = 0, end = 0) {
    const stats = new SnapshotDualStats(), opened = await this.openMessageCursor(session, 1000, true, begin, end)
    try { let more = true; while (more) { const batch = await this.fetchMessageBatch(opened.cursor); for (const row of batch.rows) stats.add(row); more = batch.hasMore } }
    finally { await this.closeMessageCursor(opened.cursor) }
    return { success: true, data: stats.finish() }
  }
  async getAnnualReportStats(sessions: string[], begin = 0, end = 0) { return this.getAggregateStats(sessions, begin, end) }
  async getAnnualReportExtras() { return { success: false, error: '扩展统计使用完整消息游标逐条分析' } }
  async getMediaStream(options: { sessionId?: string; mediaType?: 'image' | 'video' | 'all'; beginTimestamp?: number; endTimestamp?: number; limit?: number; offset?: number } = {}) {
    const limit = options.limit ?? 100, offset = options.offset ?? 0, begin = options.beginTimestamp ?? 0, end = options.endTimestamp ?? 0
    integer(limit, 1, 500); integer(offset, 0, 1000000); integer(begin); integer(end)
    if (options.mediaType && !['image', 'video', 'all'].includes(options.mediaType)) throw Error('媒体类型无效')
    const sessions = options.sessionId ? [options.sessionId] : (await this.getSessions()).sessions.map(row => String(row.username || row.user_name || '')).filter(Boolean)
    const sources: Array<{ session: string; table: Table; iterator: Iterator<Row>; next: IteratorResult<Row> }> = [], items: Row[] = []
    try {
      const catalog = sessions.length ? this.messageCatalog() : new Map()
      for (const session of new Set(sessions)) for (const table of this.messageTables(session, catalog)) {
        const type = options.mediaType === 'image' ? '=3' : options.mediaType === 'video' ? '=43' : 'IN (3,43)'
        const statement = this.database(table.entry).prepare(`SELECT * FROM ${quote(table.name)} WHERE (local_type & 4294967295) ${type} AND create_time>=?${end ? ' AND create_time<=?' : ''} ORDER BY create_time DESC,local_id DESC`); statement.setReadBigInts(true)
        const iterator = statement.iterate(...(end ? [begin, end] : [begin]))
        table.entry.readers = (table.entry.readers || 0) + 1
        const source = { session, table, iterator, next: { done: true, value: undefined } as IteratorResult<Row> }; sources.push(source); source.next = iterator.next()
      }
      let skipped = 0, more = false
      while (true) {
        const available = sources.filter(source => !source.next.done)
        if (!available.length) break
        available.sort((a, b) => -this.compare({ ...a.next.value, _db_path: a.table.entry.source }, { ...b.next.value, _db_path: b.table.entry.source }) || a.session.localeCompare(b.session))
        const source = available[0], raw = source.next.value!
        if (skipped++ >= offset) {
          if (items.length >= limit) { more = true; break }
          const row = this.messageRow(raw, source.table), type = Number(BigInt(row.local_type) & 0xffffffffn)
          items.push({ sessionId: source.session, mediaType: type === 3 ? 'image' : 'video', localId: Number(row.local_id), serverId: String(row.server_id || ''), createTime: Number(row.create_time), localType: type, senderUsername: row.sender_username, isSend: row.computed_is_send, ...snapshotMediaIdentifiers(row) })
        }
        source.next = source.iterator.next()
      }
      return { success: true, items, hasMore: more, nextOffset: offset + items.length }
    } finally { for (const source of sources) { source.iterator.return?.(); source.table.entry.readers!-- } }
  }
  async listMessageDbs() { this.guard(); return { success: true, data: this.entries.filter(entry => /^message_\d+\.db$/i.test(basename(entry.source))).map(entry => entry.source) } }
  // A materialized media snapshot has no native voice API. Use the exact
  // conversation and an unrounded server id, or a unique time within that chat.
  async getVoiceData(sessionId: string, createTime: number, _candidates: string[], localId = 0, svrId: string | number = 0) {
    const result = await this.getVoiceDataBatch([{ session_id: sessionId, create_time: createTime, local_id: localId, svr_id: svrId }])
    return { success: true, snapshot: true, hex: result.rows[0]?.hex }
  }

  async getVoiceDataBatch(requests: Array<{session_id: string; create_time: number; local_id?: number; svr_id?: string | number}>) {
    this.guard()
    if (!Array.isArray(requests) || requests.length > 128) throw Error('语音批次超出范围')
    const rows: Array<{index: number; hex: string}> = []
    const found = new Map<number, string | null>()
    let remaining = 32 * 1024 * 1024 // cap the serialized audio payload per preload batch
    const sources = this.entries.filter(e => /^media(?:_\d+)?\.db$/i.test(basename(e.source)))
    if (!requests.length || !sources.length) return { success: true, rows }
    for (const entry of sources) {
      const names = this.query(entry, "SELECT name FROM sqlite_master WHERE type='table' AND (name LIKE 'VoiceInfo%' OR name LIKE 'Name2Id%') ORDER BY name")
        .map(row => String(row.name))
      const contacts = names.find(name => /^Name2Id$/i.test(name)) || names.find(name => /^Name2Id/i.test(name))
      if (!contacts || !this.query(entry, 'PRAGMA table_info(' + quote(contacts) + ')').some(row => /^user_name$/i.test(row.name))) continue
      for (const name of names.filter(n => /^VoiceInfo/i.test(n))) {
        const columns = new Set(this.query(entry, 'PRAGMA table_info(' + quote(name) + ')').map(row => String(row.name).toLowerCase()))
        const field = (...aliases: string[]) => aliases.find(c => columns.has(c))
        const data = field('voice_data', 'buf', 'voicebuf', 'data')
        const chat = field('chat_name_id', 'chatnameid', 'chat_nameid')
        const time = field('create_time', 'createtime', 'time')
        const id = field('msg_svr_id', 'msgsvrid', 'svr_id', 'svrid', 'server_id', 'serverid')
        if (!data || !chat || (!time && !id)) continue
        const table = quote(name)
        // All identifiers except table names come from the fixed lists above.
        const select = 'SELECT hex(' + data + ') AS hex FROM ' + table + ' WHERE ' + chat +
          ' IN (SELECT rowid FROM ' + quote(contacts) + ' WHERE user_name=?) AND length(' + data + ') BETWEEN 1 AND 2097152 AND '
        const db = this.database(entry)
        const byId = id && db.prepare(select + id + '=? LIMIT 2')
        const byTime = time && db.prepare(select + time + '=? LIMIT 2')
        for (const [index, req] of requests.entries()) {
          if (!req.session_id || found.get(index) === null) continue
          const sid = String(req.svr_id ?? '0')
          if (!/^\d{1,20}$/.test(sid) || (typeof req.svr_id === 'number' && !Number.isSafeInteger(req.svr_id))) continue
          let matches: Row[]
          if (byId && sid !== '0') {
            const n = BigInt(sid)
            if (n >= (1n << 64n)) continue
            matches = byId.all(req.session_id, BigInt.asIntN(64,n))
          } else if (byTime && Number.isSafeInteger(req.create_time) && req.create_time > 0) {
            matches = byTime.all(req.session_id, req.create_time)
          } else continue
          if (!matches.length) continue
          const hex = String(matches[0].hex)
          if (!found.has(index)) remaining -= hex.length
          found.set(index, remaining < 0 || matches.length > 1 || (found.has(index) && found.get(index) !== hex) ? null : hex)
        }
      }
    }
    for (const [index, hex] of found) if (hex) rows.push({index, hex})
    return { success: true, rows }
  }

  async listMediaDbs() { this.guard(); return { success: true, data: this.entries.filter(entry => /media|resource|hardlink/i.test(entry.relative)).map(entry => entry.source) } }
  async resolveImageHardlink(identifier: string, accountDir?: string) {
    this.guard()
    const token = String(identifier || '').trim().toLowerCase(), account = dirname(this.root)
    if (!/^[a-f0-9]{32}$/.test(token)) return { success: false, error: '图片标识格式无效' }
    if (accountDir && realpathSync(accountDir).toLowerCase() !== account.toLowerCase()) return { success: false, error: '图片目录不属于当前账号' }
    const entry = this.pick('hardlink'), table = this.tableFor(entry, ['image_hardlink_info_v4', 'image_hardlink_info'])
    const rows = this.query(entry, `SELECT h.*,d1.username AS directory_one,d2.username AS directory_two FROM ${quote(table)} h JOIN dir2id d1 ON d1.rowid=h.dir1 JOIN dir2id d2 ON d2.rowid=h.dir2 WHERE h.md5=? COLLATE NOCASE OR h.file_name IN (?,?,?,?) COLLATE NOCASE LIMIT 64`, [token, token + '.dat', token + '_h.dat', token + '_t.dat', token + '_W.dat'])
    const candidates: Array<{ row: Row; path: string; rank: number; directory: string }> = []
    for (const row of rows) {
      const first = String(row.directory_one || ''), second = String(row.directory_two || ''), file = String(row.file_name || '')
      if (!/^[a-f0-9]{32}$/i.test(first) || !/^\d{4}-\d{2}$/.test(second) || !/^[a-f0-9]{32}(?:_[htw])?\.dat$/i.test(file)) continue
      const target = join(account, 'msg', 'attach', first, second, 'Img', file)
      if (!existsSync(target)) continue
      const canonical = realpathSync(target), inside = relative(account, canonical)
      if (inside.startsWith('..') || isAbsolute(inside) || !statSync(canonical).isFile()) continue
      candidates.push({ row, path: canonical, directory: first + '/' + second, rank: /_h\.dat$/i.test(file) ? 0 : /_t\.dat$/i.test(file) ? 3 : /_w\.dat$/i.test(file) ? 2 : 1 })
    }
    if (new Set(candidates.map(candidate => candidate.directory)).size > 1) return { success: false, error: '图片索引对应多个目录，无法唯一定位' }
    candidates.sort((a, b) => a.rank - b.rank || Number(b.row.file_size || 0) - Number(a.row.file_size || 0))
    const selected = candidates[0]
    return selected ? { success: true, data: { file_name: selected.row.file_name, full_path: selected.path, file_size: selected.row.file_size, type: selected.row.type } } : { success: false, error: '图片索引中没有本机可用文件' }
  }
  async resolveImageHardlinkBatch(requests: Array<{ md5: string; accountDir?: string }>) {
    if (!Array.isArray(requests) || requests.length > 1000) return { success: false, error: '图片查询数量超出上限' }
    const rows = []
    for (const [index, request] of requests.entries()) {
      try { rows.push({ index, md5: request.md5, ...await this.resolveImageHardlink(request.md5, request.accountDir) }) }
      catch { rows.push({ index, md5: request.md5, success: false, error: '图片索引查询失败' }) }
    }
    return { success: true, rows }
  }
  async resolveVideoHardlinkMd5(identifier: string, dbPath?: string) {
    this.guard()
    const token = String(identifier || '').trim().toLowerCase().replace(/_raw$/, '')
    if (!/^[a-f0-9]{16,64}$/.test(token)) return { success: false, error: '视频标识格式无效' }
    const entry = this.pick('hardlink', dbPath), table = this.tableFor(entry, ['video_hardlink_info_v4', 'video_hardlink_info'])
    const rows = this.query(entry, `SELECT h.*,d1.username AS directory_one,d2.username AS directory_two FROM ${quote(table)} h LEFT JOIN dir2id d1 ON d1.rowid=h.dir1 LEFT JOIN dir2id d2 ON d2.rowid=h.dir2 WHERE h.md5=? COLLATE NOCASE OR h.file_name IN (?,?) COLLATE NOCASE LIMIT 32`, [token, token + '.mp4', token + '_raw.mp4'])
    const valid = rows.filter(row => /^[a-f0-9]{16,64}(?:_raw)?\.mp4$/i.test(String(row.file_name || '')))
    // Repeated sends can give identical content multiple local filenames.
    // A verified content-hash match may use any present copy in this account.
    const sameContent = valid.length > 0 && valid.every(row => String(row.md5 || '').toLowerCase() === token)
    if (!sameContent && new Set(valid.map(row => String(row.file_name).replace(/_raw(?=\.mp4$)/i, '').toLowerCase())).size > 1) return { success: false, error: '视频索引对应多个文件，无法唯一定位' }
    const account = dirname(this.root)
    for (const row of valid) {
      const first = String(row.directory_one || ''), second = String(row.directory_two || ''), file = String(row.file_name)
      const candidates = /^\d{4}-\d{2}$/.test(first) ? [join(account, 'msg', 'video', first, file)] : /^[a-f0-9]{32}$/i.test(first) && /^\d{4}-\d{2}$/.test(second) ? ['Video', 'Vid'].map(folder => join(account, 'msg', 'attach', first, second, folder, file)) : []
      for (const target of candidates) {
        if (!existsSync(target)) continue
        const canonical = realpathSync(target), inside = relative(account, canonical)
        if (inside.startsWith('..') || isAbsolute(inside) || !statSync(canonical).isFile()) continue
        return { success: true, data: { resolved_md5: file.replace(/\.mp4$/i, ''), full_path: canonical, file_name: file } }
      }
    }
    return valid[0] ? { success: true, data: { resolved_md5: String(valid[0].file_name).replace(/\.mp4$/i, '') } } : { success: false, error: '视频索引没有匹配记录' }
  }
  async resolveVideoHardlinkMd5Batch(requests: Array<{ md5: string; dbPath?: string }>) {
    if (!Array.isArray(requests) || requests.length > 1000) return { success: false, error: '视频查询数量超出上限' }
    const rows = []
    for (const [index, request] of requests.entries()) {
      try { rows.push({ index, md5: request.md5, ...await this.resolveVideoHardlinkMd5(request.md5, request.dbPath) }) }
      catch { rows.push({ index, md5: request.md5, success: false, error: '视频索引查询失败' }) }
    }
    return { success: true, rows }
  }
  async getMessageTables(session: string) { return { success: true, tables: this.messageTables(session).map(table => ({ db_path: table.entry.source, table_name: table.name, dbPath: table.entry.source, tableName: table.name })) } }
  async getMessageTableStats(session: string) { return { success: true, tables: this.messageTables(session).map(table => ({ db_path: table.entry.source, table_name: table.name, ...this.query(table.entry, `SELECT COUNT(*) AS count,MIN(create_time) AS first_timestamp,MAX(create_time) AS last_timestamp FROM ${quote(table.name)}`)[0] })) } }
  async getMessageMeta(file: string, table: string, limit: number, offset: number) { integer(limit, 1, 5000); integer(offset); return { success: true, rows: this.query(this.pick('message', file), `SELECT * FROM ${quote(table)} ORDER BY local_id DESC LIMIT ? OFFSET ?`, [limit, offset]) } }
  async getSessionMessageDateCounts(session: string) {
    const counts: Record<string, number> = {}
    for (const table of this.messageTables(session)) for (const row of this.query(table.entry, `SELECT date(create_time,'unixepoch','localtime') AS date,COUNT(*) AS count FROM ${quote(table.name)} GROUP BY date`)) if (row.date) counts[String(row.date)] = (counts[String(row.date)] || 0) + Number(row.count)
    return { success: true, counts }
  }
  async getMessageDates(session: string) { return { success: true, dates: Object.keys((await this.getSessionMessageDateCounts(session)).counts).sort() } }
  async getSessionMessageDateCountsBatch(sessions: string[]) { const data: Record<string, Record<string, number>> = {}; for (const session of sessions) data[session] = (await this.getSessionMessageDateCounts(session)).counts; return { success: true, data } }
  async getMessagesByType(session: string, type: number, ascending = false, limit = 0, offset = 0) {
    integer(type); integer(limit, 0, 5000); integer(offset)
    return { success: true, rows: this.readMessagePage(session, ascending, limit, offset, { type }) }
  }
  async getMessageCount(session: string) { return { success: true, count: this.messageTables(session).reduce((count, table) => count + Number(this.query(table.entry, `SELECT COUNT(*) AS n FROM ${quote(table.name)}`)[0].n), 0) } }
  async getMessageCounts(sessions: string[]) { const counts: Record<string, number> = {}; for (const session of sessions) counts[session] = (await this.getMessageCount(session)).count; return { success: true, counts } }
  async getSessionMessageCounts(sessions: string[]) { return this.getMessageCounts(sessions) }

  private snsPosts(): NonNullable<OpenWcdbCore['snsCache']> {
    const entry = this.pick('sns'), fingerprint = this.fingerprint(entry)
    if (this.snsCache?.fingerprint === fingerprint) return this.snsCache
    entry.db?.close(); entry.db = undefined
    const table = this.tableFor(entry, ['SnsTimeLine'])
    const timeColumn=this.query(entry,`PRAGMA table_info(${quote(table)})`).map(c=>String(c.name)).find(n=>/^create_?time$/i.test(n))
    const rows = this.query(entry, `SELECT tid,user_name,content${timeColumn?', '+quote(timeColumn)+' AS create_time':''} FROM ${quote(table)}`)
    const records: ReturnType<typeof parseSnapshotRecord>[] = []; let skipped = 0
    for (const row of rows) { try { records.push(parseSnapshotRecord(row)) } catch { skipped++ } }
    if (rows.length && !records.length) throw Error('已读取到朋友圈记录，但内容格式尚未成功解析')
    records.sort(({post:a}, {post:b}) => b.createTime - a.createTime || (a.tid < b.tid ? 1 : a.tid > b.tid ? -1 : 0))
    const posts = records.map(r => r.post)
    return this.snsCache = { fingerprint, posts, records, skipped }
  }
  async getFriendActivity(query: FriendActivityQuery) {
    const snapshot = this.snsPosts()
    snapshot.activity ??= createActivityIndex(snapshot.records, snapshot.skipped)
    return snapshot.activity(query)
  }
  async getSnsTimeline(limit = 20, offset = 0, usernames?: string[], keyword?: string, startTime = 0, endTime = 0) {
    integer(limit, 1, 5000); integer(offset); integer(startTime); integer(endTime)
    if (usernames && (!Array.isArray(usernames) || usernames.length > 5000 || usernames.some(u => typeof u !== 'string'))) throw Error('朋友圈账号筛选无效')
    if (keyword !== undefined && (typeof keyword !== 'string' || keyword.length > 4096)) throw Error('朋友圈关键词无效')
    const snapshot = this.snsPosts(), users = usernames?.length ? new Set(usernames) : null
    // The snapshot is sorted newest first. Locate both inclusive bounds even
    // when multiple posts have the same second, then stop after one extra hit.
    const {posts} = snapshot
    const firstAtOrBefore = (seconds:number) => {
      let lo=0, hi=posts.length
      while (lo < hi) {
        const mid = lo + Math.floor((hi-lo)/2)
        if (posts[mid].createTime > seconds) lo=mid+1
        else hi=mid
      }
      return lo
    }
    const begin = endTime ? firstAtOrBefore(endTime) : 0
    const end = startTime ? firstAtOrBefore(startTime-1) : posts.length
    const meta = { success:true, skippedInvalid:snapshot.skipped, revision:hash(snapshot.fingerprint).slice(0,24) }
    if (!users && !keyword) {
      const from = begin+offset, to = Math.min(from+limit,end)
      return { ...meta, timeline:posts.slice(from,to), hasMore:to<end }
    }
    const timeline: typeof posts = []
    let skip = offset
    for (let i=begin;i<end;i++) {
      const p=posts[i]
      if ((users && !users.has(p.username)) || (keyword && !p.contentDesc.includes(keyword))) continue
      if (skip) { skip--; continue }
      if (timeline.length === limit) return {...meta,timeline,hasMore:true}
      timeline.push(p)
    }
    return {...meta,timeline,hasMore:false}
  }
  async getSnsUsernames() { return { success: true, usernames: [...new Set(this.snsPosts().posts.map(p => p.username))].sort() } }
  async getSnsExportStats(myAccountId?: string) { const posts = this.snsPosts().posts; return { success: true, data: { totalPosts: posts.length, totalFriends: new Set(posts.map(p => p.username)).size, myPosts: myAccountId ? posts.filter(p => p.username === myAccountId).length : null } } }
  async getSnsAnnualStats(begin: number, end: number) { integer(begin); integer(end); const timeline = this.snsPosts().posts.filter(p => (!begin || p.createTime >= begin) && (!end || p.createTime <= end)); const typeCounts: Record<string, number> = {}; for (const post of timeline) typeCounts[String(post.type)] = (typeCounts[String(post.type)] || 0) + 1; return { success: true, data: { totalPosts: timeline.length, totalFriends: new Set(timeline.map(p => p.username)).size, typeCounts } } }

  private protection(entry: Entry, writable: boolean) { return new ProtectionDatabase(this.resourcesPath, entry.source, this.entryKey(entry), writable) }
  private async messageProtection(sessions: string[], action: 'check' | 'install' | 'uninstall') {
    if (!Array.isArray(sessions) || sessions.length > 5000 || sessions.some(s => typeof s !== 'string' || !s || s.length > 256)) throw Error('会话列表无效')
    const rows = []
    for (const sessionId of [...new Set(sessions)]) {
      const created: Array<{ entry: Entry; name: string }> = []
      try {
        const tables = this.messageTables(sessionId)
        if (!tables.length) throw Error('此会话没有可保护的消息表')
        let installed = 0, alreadyInstalled = true
        for (const table of tables) {
          const rules=revokeRuleNames(table.name), db=this.protection(table.entry,action!=='check')
          try {
            const names=db.rows("SELECT name FROM sqlite_master WHERE type='trigger'").map(row=>row.name)
            const present=rules.names.every(name=>names.includes(name))
            alreadyInstalled &&=present
            if(action==='install'&&!present){
              const previous=db.rows(`SELECT name,sql FROM sqlite_master WHERE type='trigger' AND name IN (${[rules.legacy,...rules.names].map(name=>"'"+name+"'").join(',')})`)
              installRevokeRules(db,table.name)
              for(const name of rules.names)created.push({entry:table.entry,name})
              for(const old of previous)if(old.sql)created.push({entry:table.entry,name:'__restore__'+old.sql})
            }else if(action==='uninstall')db.transaction(()=>{for(const name of [rules.legacy,...rules.names])db.exec(`DROP TRIGGER IF EXISTS ${quote(name)}`)})
            const active=db.rows("SELECT name FROM sqlite_master WHERE type='trigger'").map(row=>row.name)
            if(rules.names.every(name=>active.includes(name)))installed++
          } finally { db.close() }
        }
        rows.push({ sessionId, success: true, installed: installed === tables.length, alreadyInstalled, partial: installed > 0 && installed < tables.length })
      } catch (error) {
        let rollbackFailed = false
        for (const item of [...created.filter(item=>!item.name.startsWith('__restore__')).reverse(),...created.filter(item=>item.name.startsWith('__restore__'))]) {
          let db: ProtectionDatabase | undefined
          try { db = this.protection(item.entry, true); db.transaction(() => db!.exec(item.name.startsWith('__restore__')?item.name.slice(11):`DROP TRIGGER IF EXISTS ${quote(item.name)}`)) }
          catch { rollbackFailed = true } finally { db?.close() }
        }
        rows.push({ sessionId, success: false, error: String(error).replace(/\b[a-f0-9]{32,}\b/gi, '[已隐藏]') + (rollbackFailed ? '；部分规则未能回滚，请刷新状态后卸载' : '') })
      }
    }
    return { success: true, rows }
  }
  checkMessageAntiRevokeTriggers(sessions: string[]) { return this.messageProtection(sessions, 'check') }
  installMessageAntiRevokeTriggers(sessions: string[]) { return this.messageProtection(sessions, 'install') }
  uninstallMessageAntiRevokeTriggers(sessions: string[]) { return this.messageProtection(sessions, 'uninstall') }
  async checkSnsBlockDeleteTrigger() { const db = this.protection(this.pick('sns'), false); try { return { success: true, installed: db.rows("SELECT name FROM sqlite_master WHERE type='trigger' AND name='alpha_rebuild_sns_delete_v1'").length > 0 } } finally { db.close() } }
  async installSnsBlockDeleteTrigger() { const db = this.protection(this.pick('sns'), true); try { const alreadyInstalled = db.rows("SELECT name FROM sqlite_master WHERE type='trigger' AND name='alpha_rebuild_sns_delete_v1'").length > 0; db.transaction(() => db.exec('CREATE TRIGGER IF NOT EXISTS alpha_rebuild_sns_delete_v1 BEFORE DELETE ON SnsTimeLine BEGIN SELECT RAISE(IGNORE); END;')); return { success: true, alreadyInstalled } } finally { db.close() } }
  async uninstallSnsBlockDeleteTrigger() { const db = this.protection(this.pick('sns'), true); try { db.transaction(() => db.exec('DROP TRIGGER IF EXISTS alpha_rebuild_sns_delete_v1')); return { success: true } } finally { db.close() } }
  async deleteSnsPost(postId: string) {
    if (!/^-?\d{1,20}$/.test(postId)) throw Error('朋友圈标识无效')
    const id = BigInt.asIntN(64, BigInt(postId)).toString(), entry = this.pick('sns'), table = this.tableFor(entry, ['SnsTimeLine'])
    this.writer(entry, db => { const original = this.query(entry, `SELECT * FROM ${quote(table)} WHERE tid=?`, [id])[0]; if (!original) throw Error('朋友圈记录不存在'); this.remember({ entry, name: table }, id, original); db.prepare(`DELETE FROM ${quote(table)} WHERE tid=?`).run(id) })
    this.snsCache = undefined; return { success: true, scope: 'private-snapshot' }
  }

  async getLiveMessages(session: string, limit=240, previous?: string) {
    this.guard();integer(limit,1,1000)
    if(typeof session!=='string'||!session||session.length>256)throw Error('会话参数无效')
    const revision=hash([this.root,this.myAccountId,session,limit,this.mutationRevision,...this.entries.filter(entry=>/message_\d+\.db$|contact\.db$/i.test(entry.source)).map(entry=>this.fingerprint(entry))].join('|')).slice(0,32)
    if(typeof previous==='string'&&previous===revision)return {success:true,unchanged:true,revision,messages:[]}
    const result=await this.getMessages(session,limit,0)
    return {...result,revision,unchanged:false}
  }
  // A page is a contiguous slice of each ordered shard. For deep pages merge
  // only the ordering keys, then let SQLite skip to the selected slice. Neither
  // message bodies nor sender profiles are decoded for skipped history.
  private readMessagePage(session: string, ascending: boolean, limit: number, offset: number,
    filter: {type?: number; minimum?: number} = {}): Row[] {
    if (!session || typeof session !== 'string') throw Error('会话标识不能为空')
    const catalog = this.messageCatalog()
    const tables = this.messageTables(session, catalog)
    if (!tables.length) return []
    const where = filter.type !== undefined ? ' WHERE local_type=?' : filter.minimum !== undefined ? ' WHERE create_time>=?' : ''
    const params = where ? [filter.type ?? filter.minimum!] : []
    const direction = ascending ? 'ASC' : 'DESC'
    const order = ' ORDER BY create_time ' + direction + ',local_id ' + direction
    const count = limit === 0 ? -1 : limit
    const sources = tables.map(table => ({
      db: catalog.get(table.entry)!.db, table,
      clause: ' FROM ' + quote(table.name) + where + order,
      skip: 0, take: 0, rows: [] as Row[]
    }))
    const fetch = (source: typeof sources[number], take: number, skip: number) => {
      const statement = source.db.prepare('SELECT *' + source.clause + ' LIMIT ? OFFSET ?')
      statement.setReadBigInts(true)
      source.rows = statement.all(...params, take, skip)
    }
    if (sources.length === 1) {
      fetch(sources[0], count, offset)
    } else {
      // Walk a bounded set of live SQLite cursors. All of them are released in
      // this synchronous call, including on errors and early end of a page.
      type Reader = { source: typeof sources[number]; iterator: Iterator<Row>; next: IteratorResult<Row> }
      const readers: Reader[] = []
      const deep = offset > 0
      const stop = limit ? Math.min(Number.MAX_SAFE_INTEGER, offset + limit) : Number.MAX_SAFE_INTEGER
      try {
        for (const source of sources) {
          const query = (deep ? 'SELECT create_time,local_id' : 'SELECT *') + source.clause + ' LIMIT ?'
          const stmt = source.db.prepare(query)
          stmt.setReadBigInts(true)
          const iterator = stmt.iterate(...params, limit ? stop : -1)
          const reader: Reader = {source,iterator,next:{done:true,value:undefined}}
          readers.push(reader)
          reader.next = iterator.next()
        }
        for (let pos=0; pos<stop; pos++) {
          let first: Reader | undefined
          for (const candidate of readers) {
            if (candidate.next.done) continue
            if (!first) { first=candidate; continue }
            const left = candidate.next.value, right = first.next.value as Row
            const diff = Number(left.create_time) - Number(right.create_time) ||
              this.compareLocalIds(left,right) ||
              candidate.source.table.entry.source.localeCompare(first.source.table.entry.source)
            if (ascending ? diff < 0 : diff > 0) first=candidate
          }
          if (!first) break
          if (pos < offset) first.source.skip++
          else if (deep) first.source.take++
          else first.source.rows.push(first.next.value as Row)
          if (pos + 1 < stop) first.next=first.iterator.next()
        }
      } finally {
        for (const reader of readers) reader.iterator.return?.()
      }
      if (deep) for (const source of sources) if (source.take) fetch(source,source.take,source.skip)
    }
    const messages: Row[] = []
    for (const {db,table,rows} of sources) {
      this.primeSenders(db,table.entry,rows)
      for (const row of rows) messages.push(this.messageRow(row,table))
    }
    if (sources.length > 1) messages.sort((a,b) => ascending ? this.compare(a,b) : this.compare(b,a))
    return messages
  }

  async getMessages(session: string, limit = 100, offset = 0) {
    integer(limit, 1, 5000); integer(offset)
    return { success: true, messages: this.readMessagePage(session, false, limit, offset) }
  }
  async getNewMessages(session: string, minimum: number, limit = 100) {
    integer(minimum); integer(limit, 1, 5000)
    return { success: true, messages: this.readMessagePage(session, true, limit, 0, { minimum }) }
  }
  async getMessageById(session: string, localId: number) { return this.findMessage(session, 'local_id', localId) }
  async getMessageByServerId(session: string, serverId: string) { return this.findMessage(session, 'server_id', serverId) }
  private async findMessage(session: string, column: string, value: number | string) {
    if (column === 'server_id') {
      if (!/^-?\d{1,20}$/.test(String(value))) throw new Error('服务器消息标识格式无效')
      const number = BigInt(value)
      if (number < -(1n << 63n) || number > (1n << 64n) - 1n) throw new Error('服务器消息标识超出64位范围')
      value = BigInt.asIntN(64, number).toString()
    }
    const matches = this.messageTables(session).flatMap(table => this.query(table.entry, `SELECT * FROM ${quote(table.name)} WHERE ${quote(column)}=?`, [value]).map(row => this.messageRow(row, table)))
    if (matches.length > 1) return { success: false, error: '消息标识在多个分片中重复，需要时间或数据库定位' }
    return { success: true, message: matches[0] || null, row: matches[0] || null }
  }
  async searchMessages(keyword: string, session: string | null, limit = 100, offset = 0, begin = 0, end = 0) {
    integer(limit, 1, 5000); integer(offset); integer(begin); integer(end)
    const sessions = session ? [session] : [...new Set((await this.getSessions()).sessions
      .map(row => String(row.username || row.user_name || '')).filter(Boolean))]
    const messages: Row[] = []
    const emptySessionIds: string[] = []
    const catalog = sessions.length ? this.messageCatalog() : new Map()
    const maxRows = limit + offset
    const clauses = ['instr(CAST(message_content AS TEXT),?)>0'], values: any[] = [keyword]
    if (begin) { clauses.push('create_time>=?'); values.push(begin) }
    if (end) { clauses.push('create_time<=?'); values.push(end) }
    values.push(maxRows)
    const newestFirst = (a:Row,b:Row) => this.compare(b,a)
    for (const id of sessions) {
      let matched = false
      for (const table of this.messageTables(id, catalog)) {
        const rows = this.query(table.entry, `SELECT * FROM ${quote(table.name)} WHERE ${clauses.join(' AND ')} ORDER BY create_time DESC,local_id DESC LIMIT ?`, values)
        if (!rows.length) continue
        matched = true
        for (const row of rows) messages.push({...this.messageRow(row, table), session_id:id})
        // Keep only the top prefix instead of retaining all search hits from
        // every shard. Nothing below it can re-enter the requested window.
        if (messages.length > maxRows * 2) {
          messages.sort(newestFirst)
          messages.length = maxRows
        }
      }
      if (!matched && !session) emptySessionIds.push(id)
    }
    messages.sort(newestFirst)
    const page = messages.slice(offset,maxRows)
    return session ? {success:true,messages:page} : {success:true,messages:page,emptySessionIds}
  }
  async getContactsCompact(usernames: string[] = []) {
    const entry = this.pick('contact'), table = this.tableFor(entry, ['contact'])
    if (!usernames.length) return { success: true, contacts: this.query(entry, `SELECT * FROM ${quote(table)}`) }
    const columns = this.query(entry, `PRAGMA table_info(${quote(table)})`).map(row => String(row.name))
    const usernameColumn = columns.find(name => ['username', 'user_name'].includes(name.toLowerCase()))
    if (!usernameColumn) throw Error('联系人账号字段尚未适配')
    const names = [...new Set(usernames)], contacts: Row[] = []
    for (let offset = 0; offset < names.length; offset += 500) {
      const batch = names.slice(offset, offset + 500)
      contacts.push(...this.query(entry, `SELECT * FROM ${quote(table)} WHERE ${quote(usernameColumn)} IN (${batch.map(() => '?').join(',')})`, batch))
    }
    return { success: true, contacts }
  }
  private snapshotGroups(): Map<string, SnapshotGroup> {
    const entry = this.pick('contact'), db = this.database(entry)
    const fingerprint = String((this.state!.prepare('SELECT fingerprint FROM snapshots WHERE source=?').get(entry.source) as Row)?.fingerprint || '')
    if (!this.groupCache || this.groupCache.fingerprint !== fingerprint) this.groupCache = { fingerprint, groups: readSnapshotGroups(db) }
    return this.groupCache.groups
  }
  async getGroupMembers(chatroomId: string) {
    try {
      const group = this.snapshotGroups().get(chatroomId)
      if (!group || group.error) return { success: false, error: group?.error || '本地尚未保存该群成员资料，请在微信中查看该群后刷新' }
      return { success: true, members: group.members.map(member => ({ ...member })) }
    } catch (error) { return { success: false, error: String(error) } }
  }
  async getGroupMemberCount(chatroomId: string) {
    const result = await this.getGroupMembers(chatroomId)
    return result.success ? { success: true, count: result.members!.length } : { success: false, error: result.error }
  }
  async getGroupMemberCounts(chatroomIds: string[]) {
    if (!chatroomIds.length) return { success: true, map: {} as Record<string, number> }
    try {
      const groups = this.snapshotGroups(), map: Record<string, number> = Object.create(null)
      for (const id of new Set(chatroomIds)) { const group = groups.get(id); if (group && !group.error) map[id] = group.members.length }
      return { success: true, map }
    } catch (error) { return { success: false, error: String(error) } }
  }
  async getGroupNicknames(chatroomId: string) {
    const result = await this.getGroupMembers(chatroomId)
    return result.success ? { success: true, nicknames: Object.fromEntries(result.members!.filter(member => member.groupNickname).map(member => [member.username, member.groupNickname!])) } : { success: false, error: result.error }
  }
  async getChatRoomExtBuffer(chatroomId: string) {
    try { const group = this.snapshotGroups().get(chatroomId); return group ? { success: true, extBuffer: group.extBuffer || '' } : { success: false, error: '本地暂无该群资料' } }
    catch (error) { return { success: false, error: String(error) } }
  }
  async getContact(username: string) { return { success: true, contact: (await this.getContactsCompact([username])).contacts[0] || null } }
  async getContactTypeCounts() {
    const counts = { private: 0, group: 0, official: 0, former_friend: 0, blocked: 0 }
    const excluded = new Set(['medianote', 'floatbottle', 'qmessage', 'qqmail', 'fmessage'])
    for (const row of (await this.getContactsCompact()).contacts) {
      const username = String(row.username || row.user_name || ''), localType = Number(row.local_type || row.localType || 0), flag = Number(row.flag || row.contact_flag || 0)
      if (!username) continue
      const residual = !username.startsWith('gh_') && ((localType === 0 && row.quan_pin) || (localType === 3 && flag !== 4 && (row.quan_pin || row.alias || row.remark)))
      if (username.endsWith('@chatroom')) counts.group++
      else if (username.startsWith('gh_') && localType === 1 && username !== 'gh_f0a92aa7146c') counts.official++
      else if (!username.startsWith('gh_') && (flag & 8) === 8) counts.blocked++
      else if (residual) counts.former_friend++
      else if (localType === 1 && !excluded.has(username)) counts.private++
    }
    return { success: true, counts }
  }
  async getContactAliasMap(usernames: string[]) { return { success: true, map: usernames.length ? Object.fromEntries((await this.getContactsCompact(usernames)).contacts.map(row => [row.username || row.user_name, row.alias || ''])) : {} } }
  async getContactFriendFlags(usernames: string[]) { return { success: true, map: usernames.length ? Object.fromEntries((await this.getContactsCompact(usernames)).contacts.map(row => [row.username || row.user_name, Number(row.local_type || 0) === 1 && (Number(row.flag || 0) & 8) === 0 && !String(row.username || '').startsWith('gh_') && !String(row.username || '').endsWith('@chatroom')])) : {} } }
  async getDisplayNames(usernames: string[]) { return { success: true, map: usernames.length ? Object.fromEntries((await this.getContactsCompact(usernames)).contacts.map(row => [row.username || row.user_name, row.remark || row.nick_name || row.nickname || row.username || row.user_name])) : {} } }
  async getAvatarUrls(usernames: string[]) { return { success: true, map: usernames.length ? Object.fromEntries((await this.getContactsCompact(usernames)).contacts.map(row => [row.username || row.user_name, row.big_head_url || row.small_head_url || row.avatar_url || ''])) : {} } }

  async openMessageCursor(session: string, batch: number, ascending: boolean, begin = 0, end = 0, projection = 'full') {
    integer(batch, 1, 5000); integer(begin); integer(end)
    if (this.cursors.size >= 32) throw new Error('打开的游标过多，请关闭已有任务')
    const sources: Cursor['sources'] = []
    try {
      for (const table of this.messageTables(session)) {
        // A history/export cursor keeps an immutable reading view. It must never
        // pin the primary snapshot used by live chat reads.
        const snapshot = this.database(table.entry)
        const version = this.state!.prepare('SELECT fingerprint FROM snapshots WHERE source=?').get(table.entry.source) as Row
        const revision = statSync(table.entry.cached, { bigint: true }).mtimeNs
        const viewKey = [table.entry.source, version?.fingerprint, revision, this.mutationRevision].join('\0')
        // The per-job view is already immutable, and its lifetime is the job.
        let view = this.exportDirectory ? { entry: table.entry, references: 0 } : this.cursorViews.get(viewKey)
        if (!view) {
          const cached = join(dirname(table.entry.cached), '.cursor-' + randomUUID())
          try {
            // SQLite obtains a consistent copy even if a different worker
            // commits an edit while the export is opening its reading view.
            await backup(snapshot, cached, { rate: 2048 })
            const db = new DatabaseSync(cached, { readOnly: true, allowExtension: false })
            this.authorize(db)
            view = { entry: { ...table.entry, cached, db, detached: true, readers: 0 }, references: 0 }
            this.cursorViews.set(viewKey, view)
          } catch(error) { if(existsSync(cached))unlinkSync(cached); throw error }
        }
        const readingTable = { ...table, entry: view.entry }
        view.references++
        const conditions = [], parameters = []
        // Older imported shards can store epoch milliseconds. Normalize before
        // applying the date range and merging the ordered snapshot streams.
        const timeline = projection === 'timeline'
        const time = timeline ? '(CASE WHEN create_time > 10000000000 THEN CAST(create_time / 1000 AS INTEGER) ELSE create_time END)' : 'create_time'
        if (begin) { conditions.push(time + '>=?'); parameters.push(begin) }
        if (end) { conditions.push(time + '<=?'); parameters.push(end) }
        const direction = ascending ? 'ASC' : 'DESC'
        try {
          const timeColumn = timeline ? time + ' AS _timeline_time, ' : ''
          const statement = this.database(readingTable.entry).prepare(`SELECT ${timeColumn}* FROM ${quote(table.name)}${conditions.length ? ' WHERE ' + conditions.join(' AND ') : ''} ORDER BY ${timeline ? '_timeline_time' : 'create_time'} ${direction},local_id ${direction}`)
          statement.setReadBigInts(true)
          const iterator = statement.iterate(...parameters)
          sources.push({ iterator, next: iterator.next(), table: readingTable })
        } catch(error) { this.releaseCursorView(view.entry); throw error }
      }
      const cursor = ++this.cursorSequence
      this.cursors.set(cursor, { sources, ascending, batch, projection })
      return { success: true, cursor }
    } catch (error) { this.releaseCursorSources(sources); throw error }
  }
  setMessageCursorProjection(cursor: number, projection: string) { const state = this.cursors.get(cursor); if (!state) throw new Error('游标已关闭'); state.projection = projection; return { success: true } }
  async fetchMessageBatch(cursor: number) {
    const state = this.cursors.get(cursor)
    if (!state) throw new Error('游标已关闭')
    const rows: Row[] = []
    const timeColumn = state.projection === 'timeline' ? '_timeline_time' : 'create_time'
    while (rows.length < state.batch) {
      const available = state.sources.filter(source => !source.next.done)
      if (!available.length) break
      available.sort((a, b) => {
        const left = a.next.value!, right = b.next.value!
        return (state.ascending ? 1 : -1) * (Number(left[timeColumn] || 0) - Number(right[timeColumn] || 0) ||
          this.compareLocalIds(left, right) || a.table.entry.source.localeCompare(b.table.entry.source))
      })
      const source = available[0]
      rows.push(this.messageRow(source.next.value!, source.table))
      source.next = source.iterator.next()
    }
    return { success: true, rows, hasMore: state.sources.some(source => !source.next.done) }
  }
  private releaseCursorView(entry: Entry) {
    for (const [key, view] of this.cursorViews) if (view.entry === entry && --view.references <= 0) {
      view.entry.db?.close(); view.entry.db=undefined
      this.cursorViews.delete(key)
      if(existsSync(view.entry.cached))unlinkSync(view.entry.cached)
      break
    }
  }
  private releaseCursorSources(sources: Cursor['sources']) { for(const source of sources) { source.iterator.return?.(); this.releaseCursorView(source.table.entry) } }
  async closeMessageCursor(cursor: number) { const state = this.cursors.get(cursor); if (state) this.releaseCursorSources(state.sources); this.cursors.delete(cursor); return { success: true } }

  private writer(entry: Entry, callback: (db: DatabaseSync) => void): void {
    this.guard()
    // Long-lived cursors own detached copies. Edits only lock the primary
    // copy for this transaction and are visible to subsequently opened views.
    this.database(entry)
    entry.db?.close(); entry.db = undefined
    let writer: DatabaseSync
    try { writer = new DatabaseSync(entry.cached, { allowExtension: false }) }
    catch (error) { throw new Error(`打开本地编辑副本失败：${String(error)}`) }
    try { writer.exec('BEGIN IMMEDIATE'); callback(writer); writer.exec('COMMIT');this.mutationRevision++ }
    catch (error) { if (writer.isTransaction) writer.exec('ROLLBACK'); throw new Error(`本地副本事务失败：${String(error)}`) }
    finally { writer.close() }
  }
  private remember(table: Table, localId: string, original: Row | null): void {
    this.state!.prepare('INSERT OR IGNORE INTO originals(source,table_name,local_id,original) VALUES (?,?,?,?)').run(table.entry.source, table.name, localId, original === null ? null : serialize(original))
  }
  private locate(session: string, localId: number, time = 0): { table: Table; row: Row } {
    integer(localId, 1); integer(time)
    const matches = this.messageTables(session).flatMap(table => this.query(table.entry, `SELECT * FROM ${quote(table.name)} WHERE local_id=?${time ? ' AND create_time=?' : ''}`, time ? [localId, time] : [localId]).map(row => ({ table, row })))
    if (matches.length !== 1) throw new Error(matches.length ? '消息定位不唯一，已停止编辑' : '消息不存在或时间已变化')
    return matches[0]
  }
  async updateMessage(session: string, localId: number, time: number, content: string) {
    return this.updateMessageFields(session, localId, time, { content })
  }
  async updateMessageFields(session: string, localId: number, time: number, changes: { content?: string; createTime?: number }) {
    const { table, row } = this.locate(session, localId, time)
    if (!changes || (changes.content === undefined && changes.createTime === undefined)) throw new Error('没有修改内容')
    if (changes.content !== undefined && (typeof changes.content !== 'string' || Buffer.byteLength(changes.content) > 16 * 1024 * 1024)) throw new Error('消息内容格式或长度无效')
    if (changes.createTime !== undefined) integer(changes.createTime, 1, 0xffffffff)
    const fields: string[] = [], values: any[] = []
    if (changes.content !== undefined) {
      fields.push('message_content=?'); values.push(changes.content)
      // Readers prefer the compressed payload. Leaving it populated makes a
      // successful edit revert as soon as history/live messages are reloaded.
      if (Object.hasOwn(row, 'compress_content')) { fields.push('compress_content=?'); values.push(null) }
      for (const flag of ['WCDB_CT_message_content', 'WCDB_CT_compress_content']) if (Object.hasOwn(row, flag)) { fields.push(`${quote(flag)}=?`); values.push(0) }
    }
    if (changes.createTime !== undefined) { fields.push('create_time=?'); values.push(changes.createTime) }
    this.writer(table.entry, db => {
      this.remember(table, String(localId), row)
      if (db.prepare(`UPDATE ${quote(table.name)} SET ${fields.join(',')} WHERE local_id=? AND create_time=?`).run(...values, localId, row.create_time).changes !== 1) throw new Error('消息已变化，编辑已回滚')
    })
    return { success: true, scope: 'private-snapshot', originalPreserved: true }
  }
  async deleteMessage(session: string, localId: number, time: number) {
    const { table, row } = this.locate(session, localId, time)
    this.writer(table.entry, db => {
      this.remember(table, String(localId), row)
      if (db.prepare(`DELETE FROM ${quote(table.name)} WHERE local_id=? AND create_time=?`).run(localId, row.create_time).changes !== 1) throw new Error('消息已变化，删除已回滚')
    })
    return { success: true, scope: 'private-snapshot', originalPreserved: true }
  }
  async restoreMessage(session: string, localId: number, dbPathHint?: string) {
    integer(localId, 1)
    const matches = this.messageTables(session).filter(table => !dbPathHint || table.entry.source === this.pick('message', dbPathHint).source).map(table => ({ table, saved: this.state!.prepare('SELECT original FROM originals WHERE source=? AND table_name=? AND local_id=?').get(table.entry.source, table.name, String(localId)) as Row | undefined })).filter(item => item.saved)
    if (matches.length !== 1) throw new Error('没有唯一可恢复的原消息')
    const { table, saved } = matches[0]
    const original = saved!.original === null ? null : deserialize(saved!.original)
    this.writer(table.entry, db => {
      db.prepare(`DELETE FROM ${quote(table.name)} WHERE local_id=?`).run(localId)
      if (original) {
        const columns = Object.keys(original)
        db.prepare(`INSERT INTO ${quote(table.name)} (${columns.map(quote).join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(column => original[column]))
      }
    })
    this.state!.prepare('DELETE FROM originals WHERE source=? AND table_name=? AND local_id=?').run(table.entry.source, table.name, String(localId))
    return { success: true, scope: 'private-snapshot' }
  }
  async getMutationHistory() {
    this.guard()
    const sessions = (await this.getSessions()).sessions.map(row => String(row.username || row.user_name || '')).filter(Boolean)
    const map = new Map(sessions.map(session => ['msg_' + md5(session), session]))
    const rows = this.state!.prepare("SELECT source,table_name,local_id,original IS NULL AS inserted FROM originals WHERE local_id != '__session_order__' ORDER BY rowid DESC LIMIT 1000").all() as Row[]
    return { success: true, scope: 'private-snapshot', records: rows.map(row => ({ sessionId: map.get(String(row.table_name).toLowerCase()) || '', localId: Number(row.local_id), dbPath: row.source, inserted: Boolean(row.inserted) })) }
  }
  async insertTextMessage(session: string, content: string, status: number, createTime = Math.floor(Date.now() / 1000)) {
    integer(status); integer(createTime, 1)
    const tables = this.messageTables(session)
    if (!tables.length) throw new Error('没有该会话的消息表，不能猜测表结构')
    const table = tables[tables.length - 1]
    const schema = this.query(table.entry, `PRAGMA table_info(${quote(table.name)})`)
    const columns = new Set(schema.map(row => String(row.name)))
    const max = this.query(table.entry, `SELECT COALESCE(MAX(local_id),0) AS id FROM ${quote(table.name)}`)[0].id
    // Private insertions use a reserved range, keeping future source IDs free.
    const localId = BigInt(max) + 1n < (1n << 52n) ? (1n << 52n) : BigInt(max) + 1n
    if (localId > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('消息标识超出当前界面支持范围')
    const values: Row = { local_id: Number(localId), server_id: 0, local_type: 1, create_time: createTime, message_content: content, status, is_send: 1, sort_seq: BigInt(createTime) * 1000000n + localId, origin_source: '', packed_info_data: Buffer.alloc(0) }
    if (columns.has('real_sender_id')) {
      const nameTable = this.tableFor(table.entry, ['Name2Id'])
      const own = this.query(table.entry, `SELECT rowid AS id FROM ${quote(nameTable)} WHERE user_name=?`, [this.myAccountId])
      if (own.length !== 1) throw new Error('当前账号在消息库中无法唯一定位')
      values.real_sender_id = own[0].id
    }
    const fields = Object.keys(values).filter(column => columns.has(column))
    const missing = schema.filter(row => row.notnull && row.dflt_value === null && !fields.includes(String(row.name)))
    if (missing.length) throw new Error('新增消息需要的必填字段尚未适配，已停止写入')
    this.writer(table.entry, db => {
      this.remember(table, localId.toString(), null)
      db.prepare(`INSERT INTO ${quote(table.name)} (${fields.map(quote).join(',')}) VALUES (${fields.map(() => '?').join(',')})`).run(...fields.map(field => values[field]))
    })
    return { success: true, localId: Number(localId), createTime, scope: 'private-snapshot', delivered: false }
  }
  async reorderSessionsByTime() {
    const entry = this.pick('session'), table = this.tableFor(entry, ['SessionTable', 'session'])
    const schema = this.query(entry, `PRAGMA table_info(${quote(table)})`).map(row => row.name)
    if (!schema.includes('sort_timestamp') || !schema.includes('last_timestamp')) throw new Error('会话时间字段尚未适配')
    let updated = 0
    // Pin this snapshot before its private mutation so reopen does not discard it.
    this.state!.prepare('INSERT OR IGNORE INTO originals(source,table_name,local_id,original) VALUES (?,?,?,NULL)').run(entry.source, table, '__session_order__')
    this.writer(entry, db => { updated = Number(db.prepare(`UPDATE ${quote(table)} SET sort_timestamp=last_timestamp WHERE sort_timestamp IS NOT last_timestamp`).run().changes) })
    return { success: true, sourceColumn: 'last_timestamp', sortColumn: 'sort_timestamp', updatedRows: updated, alreadyNormalized: updated === 0, scope: 'private-snapshot' }
  }
}
