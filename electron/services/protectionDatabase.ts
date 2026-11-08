import { createRequire } from 'node:module'
import { validateRebuildComponent } from './bundledRebuildComponents'
import { authenticatedCipherKey } from './openDatabaseSnapshot'

/** SQLCipher is used only for explicit protection-rule schema operations.
 * Normal reads and chat edits continue to use private snapshots. */
export class ProtectionDatabase {
  private api: any
  private handle: any
  constructor(resources: string, file: string, hexKey: string, writable: boolean) {
    const dll = validateRebuildComponent(resources, 'sqlcipher')
    if (!dll) throw Error('数据库保护组件缺失或校验失败，请完整解压新版程序')
    const koffi = createRequire(__filename)('koffi'), lib = koffi.load(dll)
    this.api = {
      open: lib.func('int sqlite3_open_v2(const char*, _Out_ void**, int, const char*)'),
      close: lib.func('int sqlite3_close(void*)'), exec: lib.func('int sqlite3_exec(void*, const char*, void*, void*, void*)'),
      prepare: lib.func('int sqlite3_prepare_v2(void*, const char*, int, _Out_ void**, void*)'),
      step: lib.func('int sqlite3_step(void*)'), finalize: lib.func('int sqlite3_finalize(void*)'),
      count: lib.func('int sqlite3_column_count(void*)'), name: lib.func('const char* sqlite3_column_name(void*, int)'),
      text: lib.func('const char* sqlite3_column_text(void*, int)'), type: lib.func('int sqlite3_column_type(void*, int)')
    }
    const key = authenticatedCipherKey(file, hexKey), out = [null]
    try {
      const status = this.api.open(file, out, writable ? 2 : 1, null); this.handle = out[0]
      if (status !== 0) throw Error(`数据库无法打开（${status}）`)
      this.exec(`PRAGMA cipher='sqlcipher'; PRAGMA legacy=4; PRAGMA legacy_page_size=4096; PRAGMA hmac_check=1; PRAGMA key="x'${key.toString('hex')}'"; PRAGMA busy_timeout=3000;`)
      this.rows('SELECT count(*) AS n FROM sqlite_master')
    } catch (error) { this.close(); throw error }
    finally { key.fill(0) }
  }
  exec(sql: string): void { const code = this.api.exec(this.handle, sql, null, null, null); if (code !== 0) throw Error(code === 5 || code === 6 ? '微信数据库正忙，请稍后重试' : `数据库保护操作失败（${code}）`) }
  rows(sql: string): Array<Record<string, string | null>> {
    const out = [null], code = this.api.prepare(this.handle, sql, -1, out, null), result: Array<Record<string, string | null>> = []
    if (code !== 0) { if (out[0]) this.api.finalize(out[0]); throw Error(`读取保护状态失败（${code}）`) }
    try {
      let step
      while ((step = this.api.step(out[0])) === 100) {
        if (result.length >= 10000) throw Error('保护状态查询超过大小上限')
        const row: Record<string, string | null> = Object.create(null)
        for (let i = 0; i < this.api.count(out[0]); i++) row[this.api.name(out[0], i)] = this.api.type(out[0], i) === 5 ? null : this.api.text(out[0], i)
        result.push(row)
      }
      if (step !== 101) throw Error(`读取保护状态失败（${step}）`)
      return result
    } finally { this.api.finalize(out[0]) }
  }
  transaction(fn: () => void) { this.exec('BEGIN IMMEDIATE'); try { fn(); this.exec('COMMIT') } catch (error) { try { this.exec('ROLLBACK') } catch {}; throw error } }
  close() { if (this.handle) { this.api.close(this.handle); this.handle = null } }
}
