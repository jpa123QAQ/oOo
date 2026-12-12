import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { ConfigService } from './config'
import { KeyService as BundledKeyService } from './keyServiceBundled'
import { resolveBundledRebuildComponent } from './bundledRebuildComponents'
import { saveDatabaseKeyring } from './databaseKeyring'

/**
 * 数据库密钥默认使用随包源码构建的只读检测工具，支持已登录的 Windows 微信 4.1。
 * 每个数据库的密钥经页 HMAC 验证后以账号隔离的加密映射保存在本机。
 * 用户指定 keyProviderPath 时仍优先使用其外部实现；图片操作保留可选组件。
 *
 * 协议：以一行 JSON 写入子进程 stdin 描述请求；子进程通过 stdout 按行输出 NDJSON：
 *   {"type":"progress","message":"...","level":0}  // 可多次，转发给 onStatus
 *   {"type":"result","success":true,...}            // 恰好一次，作为最终结果
 * 随包工具必须通过清单哈希校验；不将数据库密钥映射或工具原始输出返回页面。
 */

type DbKeyResult = { success: boolean; key?: string; accountId?: string; dbPath?: string; error?: string; logs?: string[]; warning?: string }
type ImageKeyResult = { success: boolean; xorKey?: number; aesKey?: string; verified?: boolean; error?: string }

const NOT_CONFIGURED_ERROR = '未配置外部密钥获取实现，请在设置中指定可执行文件路径'

type ProviderRequest =
  | { action: 'get_db_key'; dbPath?: string; accountId?: string; internalDbKeyHex?: string }
  | { action: 'get_image_key'; accountDir?: string; accountId?: string }
  | { action: 'scan_image_key_memory'; accountDir?: string }

export class KeyProviderService {
  private configService = new ConfigService()
  private bundledService: BundledKeyService | null = null

  private bundled(): BundledKeyService | null {
    if (String(this.configService.get('keyProviderPath') || '').trim() || process.platform !== 'win32') return null
    const dll = resolveBundledRebuildComponent('key')
    if (!dll) return null
    process.env.WX_KEY_DLL_PATH = dll
    return this.bundledService ??= new BundledKeyService()
  }

  private redactStatus(message: string): string {
    return message.replace(/\b[0-9a-f]{32,64}\b/gi, '[密钥已隐藏]')
  }

  private getProviderPath(): string | null {
    const configured = String(this.configService.get('keyProviderPath') || '').trim()
    return configured && existsSync(configured) ? configured : null
  }

  private invoke<T extends { success: boolean; error?: string }>(
    request: ProviderRequest,
    onStatus?: (message: string, level: number) => void,
    timeoutMs = 120_000,
    providerOverride?: string
  ): Promise<T> {
    const providerPath = providerOverride || this.getProviderPath()
    if (!providerPath) {
      return Promise.resolve({ success: false, error: NOT_CONFIGURED_ERROR } as T)
    }

    return new Promise<T>((resolve) => {
      let settled = false
      let stdoutBuf = ''
      let stderrBuf = ''

      const child = spawn(providerPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })

      const timer = setTimeout(() => {
        if (settled) return
        finish({ success: false, error: '外部密钥获取工具执行超时' } as T)
        try { child.kill() } catch { /* ignore */ }
      }, timeoutMs)

      const finish = (result: T) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        try { child.stdin?.destroy?.() } catch {}
        const cleanup = setTimeout(() => { try { child.kill() } catch {} }, 1000)
        cleanup.unref?.()
        child.once('exit', () => clearTimeout(cleanup))
        resolve(result)
      }

      child.stdout?.setEncoding('utf8')
      child.stdout?.on('data', (chunk: string) => {
        if (settled) return
        stdoutBuf += chunk
        if (stdoutBuf.length > 1024 * 1024) {
          finish({ success: false, error: '外部密钥工具输出超过大小上限' } as T)
          try { child.kill() } catch {}
          return
        }
        let nl: number
        while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, nl).trim()
          stdoutBuf = stdoutBuf.slice(nl + 1)
          if (!line) continue
          let parsed: any
          try {
            parsed = JSON.parse(line)
          } catch {
            continue
          }
          if (parsed?.type === 'progress') {
            onStatus?.(this.redactStatus(String(parsed.message || '')), Number(parsed.level ?? 0))
          } else if (parsed?.type === 'result') {
            const { type: _type, ...rest } = parsed
            if (typeof rest.error === 'string') rest.error = this.redactStatus(rest.error)
            if (Array.isArray(rest.logs)) rest.logs = rest.logs.slice(0, 100).map((line: unknown) => this.redactStatus(String(line)))
            finish(rest as T)
          }
        }
      })
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => { stderrBuf = (stderrBuf + this.redactStatus(chunk)).slice(-65536) })

      child.on('error', (error) => {
        finish({ success: false, error: `外部密钥获取工具启动失败: ${String(error)}` } as T)
      })
      child.on('close', (code) => {
        if (settled) return
        if (code === 0) {
          finish({ success: false, error: '外部密钥获取工具未返回结果' } as T)
        } else {
          finish({ success: false, error: `外部密钥获取工具退出(code=${code})${stderrBuf ? `: ${stderrBuf.slice(0, 500)}` : ''}` } as T)
        }
      })

      try {
        child.stdin?.end(`${JSON.stringify(request)}\n`)
      } catch (error) {
        finish({ success: false, error: `写入外部密钥获取工具输入失败: ${String(error)}` } as T)
      }
    })
  }

  async autoGetDbKey(
    timeoutMs = 60_000,
    onStatus?: (message: string, level: number) => void,
    dbPath?: string,
    accountId?: string,
    internalDbKeyHex?: string
  ): Promise<DbKeyResult> {
    if (!String(this.configService.get('keyProviderPath') || '').trim() && process.platform === 'win32') {
      const helper = resolveBundledRebuildComponent('readonlyKey')
      if (helper) {
        const result = await this.invoke<DbKeyResult & { accountDir?: string; databaseKeys?: Record<string, string>; summary?: { verified: number; databases: number } }>(
          { action: 'get_db_key', dbPath, accountId }, onStatus, Math.min(Math.max(timeoutMs, 5000), 125000), helper)
        if (!result.success) return { success: false, error: result.error || '只读密钥检测失败' }
        if (!result.accountDir || !result.databaseKeys || !/^[a-f0-9]{64}$/i.test(result.key || '')) return { success: false, error: '只读密钥检测返回格式不正确' }
        const profile = process.env.WEFLOW_USER_DATA_PATH || process.env.WEFLOW_CONFIG_CWD || require('electron').app.getPath('userData')
        saveDatabaseKeyring(profile, result.accountDir, result.key!, result.databaseKeys)
        const summary = result.summary
        return { success: true, key: result.key, accountId: result.accountId, dbPath: result.dbPath,
          warning: summary && summary.verified < summary.databases ? `已验证 ${summary.verified}/${summary.databases} 个数据库；未打开过的历史分库可在微信打开对应聊天后重新获取。` : undefined }
      }
    }
    const bundled = this.bundled()
    if (bundled) return bundled.autoGetDbKey(timeoutMs, (message, level) => onStatus?.(this.redactStatus(message), level)).then(result => ({ ...result, logs: result.logs?.map(line => this.redactStatus(line)) }))
    return this.invoke<DbKeyResult>(
      { action: 'get_db_key', dbPath, accountId, internalDbKeyHex },
      onStatus,
      Math.max(timeoutMs, 1000)
    )
  }

  async autoGetImageKey(
    manualDir?: string,
    onStatus?: (message: string) => void,
    accountId?: string
  ): Promise<ImageKeyResult> {
    const bundled = this.bundled()
    if (bundled) return bundled.autoGetImageKey(manualDir, message => onStatus?.(this.redactStatus(message)), accountId)
    return this.invoke<ImageKeyResult>({ action: 'get_image_key', accountDir: manualDir, accountId }, onStatus)
  }

  async autoGetImageKeyByMemoryScan(
    userDir: string,
    onStatus?: (message: string) => void
  ): Promise<ImageKeyResult> {
    const bundled = this.bundled()
    if (bundled) return bundled.autoGetImageKeyByMemoryScan(userDir, message => onStatus?.(this.redactStatus(message)))
    return this.invoke<ImageKeyResult>({ action: 'scan_image_key_memory', accountDir: userDir }, onStatus)
  }
}
