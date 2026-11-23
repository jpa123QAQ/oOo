import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { resolveBundledRebuildComponent } from './bundledRebuildComponents'

type UnavailableReason = 'window-unavailable' | 'controls-unavailable' | 'conversation-mismatch'
type Result = { success: boolean; error?: string; message?: string; uncertain?: boolean; disconnected?: boolean; recovering?: boolean; token?: string; foregroundPreserved?: boolean; reason?: UnavailableReason }
type ConnectOptions = { allowSelection?: boolean; prepareBackground?: boolean }
export type SenderTransport = {
  request(method: 'connect' | 'send' | 'status', value: string, options?: ConnectOptions): Promise<Result>
  close(): void
}
type Dependencies = {
  scope(): string | null
  sessions(): Promise<Array<{ username: string; displayName?: string }>>
  open(): SenderTransport
}
type IdleSender = { owner: number; scope: string; helper: SenderTransport; timer: ReturnType<typeof setTimeout> }

/** Hand foreground permission only to our verified helper, never all processes. */
export function grantSenderForeground(pid: unknown, load = () => createRequire(__filename)('koffi')): boolean {
  if (process.platform !== 'win32' || !Number.isInteger(pid) || Number(pid) <= 0 || Number(pid) >= 0xffffffff) return false
  try {
    return !!load().load('user32.dll').func('int __stdcall AllowSetForegroundWindow(uint32_t dwProcessId)')(pid)
  } catch { return false }
}

/** Temporarily prevent the client from activating itself during submission. */
export function acquireSenderFocusGuard(load = () => createRequire(__filename)('koffi')): { window: string; release(): void } | null {
  if (process.platform !== 'win32') return null
  try {
    const lib = load().load('user32.dll')
    const foreground = lib.func('uintptr_t __stdcall GetForegroundWindow()')()
    const lock = lib.func('int __stdcall LockSetForegroundWindow(uint32_t uLockCode)')
    if (!foreground || !lock(1)) return null
    let released = false
    return { window: String(foreground), release() { if (!released) { released = true; lock(2) } } }
  } catch { return null }
}

/** A binding belongs to one renderer, account and conversation. Nothing retries a send. */
export class WeChatSendCoordinator {
  private connections = new Map<number, { session: string; scope: string; token: string; helper: SenderTransport; busy: boolean; statusFailures: number; requests: Set<string>; checking?: Promise<Result> }>()
  private submitting = false
  private connecting?: { owner: number; helper?: SenderTransport }
  private idle?: IdleSender
  constructor(private deps: Dependencies) {}

  private removeIdle() {
    const idle = this.idle
    if (!idle) return
    clearTimeout(idle.timer)
    this.idle = undefined
    return idle
  }

  private keepIdle(owner: number, scope: string, helper: SenderTransport) {
    this.removeIdle()?.helper.close()
    const timer = setTimeout(() => this.removeIdle()?.helper.close(), 35_000)
    timer.unref()
    this.idle = { owner, scope, helper, timer }
  }

  disconnect(owner: number, reuse = false) {
    const binding = this.connections.get(owner)
    this.connections.delete(owner)
    if (this.connecting?.owner === owner) {
      this.connecting.helper?.close()
      this.connecting = undefined
    }
    if (binding && reuse && !binding.busy && !binding.checking && binding.scope === this.deps.scope()) {
      this.keepIdle(owner, binding.scope, binding.helper)
    } else {
      binding?.helper.close()
      if (!reuse && this.idle?.owner === owner) this.removeIdle()?.helper.close()
    }
    return { success: true }
  }
  close() {
    if (this.connecting) this.disconnect(this.connecting.owner)
    for (const owner of this.connections.keys()) this.disconnect(owner)
    this.removeIdle()?.helper.close()
  }
  async status(owner: number, input: { session?: unknown; token?: unknown }): Promise<Result> {
    const binding = this.connections.get(owner)
    if (!binding || binding.scope !== this.deps.scope() || binding.session !== input?.session || binding.token !== input?.token) return { success: false, disconnected: true, error: '微信连接已失效，将自动重新连接' }
    if (binding.busy || this.submitting || this.connecting) return { success: true }
    // Focus/visibility events and polling can arrive together. Share the
    // entire check, including recovery bookkeeping, not only its pipe RPC.
    if (binding.checking) return binding.checking
    const checking = this.checkStatus(owner, binding).finally(() => {
      if (binding.checking === checking) binding.checking = undefined
    })
    binding.checking = checking
    return checking
  }
  private async checkStatus(owner: number, binding: NonNullable<ReturnType<typeof this.connections.get>>): Promise<Result> {
    try {
      const result = await binding.helper.request('status', '')
      if (this.connections.get(owner) !== binding) return { success: false, disconnected: true, error: '会话已切换' }
      if (binding.scope !== this.deps.scope()) { this.disconnect(owner); return { success: false, disconnected: true, error: '账号已切换，将自动重新连接' } }
      if (binding.busy || this.submitting || this.connecting) return { success: true }
      if (result.success) {
        binding.statusFailures = 0
        return result
      }
      binding.statusFailures = Math.min(binding.statusFailures + 1, 1000)
      // A hidden, minimized or rebuilt conversation is not a dead helper.
      // Keep the account-bound token for read-only recovery, with sending gated.
      if (!result.disconnected) {
        return { ...result, recovering: true, error: result.error || '正在等待微信窗口恢复，连接将自动复查' }
      }
      this.disconnect(owner)
      return { ...result, disconnected: true }
    } catch {
      if (this.connections.get(owner) === binding && (binding.busy || this.submitting || this.connecting)) return { success: true }
      if (this.connections.get(owner) === binding && !binding.busy) this.disconnect(owner)
      return { success: false, disconnected: true, error: '微信连接已停止，将自动重新连接' }
    }
  }
  async connect(owner: number, session: unknown, options?: ConnectOptions): Promise<Result> {
    if (this.submitting || this.connecting) return { success: false, error: '正在连接微信或提交消息，请稍候' }
    const scope = this.deps.scope()
    if (!scope) return { success: false, error: '请先连接并解锁聊天数据库' }
    if (typeof session !== 'string' || !session || session.length > 256) return { success: false, error: '会话无效' }
    this.disconnect(owner, true)
    const attempt: { owner: number; helper?: SenderTransport } = { owner }
    this.connecting = attempt
    try {
      const sessions = await this.deps.sessions(), selected = sessions.find(item => item.username === session)
      if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
      if (!selected) throw Error('当前账号中未找到此会话')
      const chat = (selected.displayName || selected.username).trim()
      if (sessions.filter(item => (item.displayName || item.username).trim() === chat).length !== 1) throw Error('存在同名会话，无法唯一核对微信接收对象')

      const idle = this.removeIdle()
      const canReuse = idle?.owner === owner && idle.scope === scope
      if (!canReuse) idle?.helper.close()
      const helper = canReuse ? idle.helper : this.deps.open()
      attempt.helper = helper
      const result = await helper.request('connect', chat, options)
      if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
      if (!result.success) {
        if (result.reason && !result.disconnected) {
          this.keepIdle(owner, scope, helper)
          attempt.helper = undefined
        }
        return result
      }
      const token = randomUUID()
      this.connections.set(owner, { session, scope, token, helper, busy: false, statusFailures: 0, requests: new Set() })
      attempt.helper = undefined
      return { success: true, token, message: '已连接微信 · ' + chat, foregroundPreserved: result.foregroundPreserved }
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : '连接微信失败' } }
    finally {
      if (this.connecting === attempt) {
        this.connecting = undefined
        attempt.helper?.close()
      }
    }
  }
  async send(owner: number, input: { session?: unknown; token?: unknown; requestId?: unknown; text?: unknown }): Promise<Result> {
    const binding = this.connections.get(owner)
    if (!binding || binding.scope !== this.deps.scope() || input?.session !== binding.session || input?.token !== binding.token) {
      if (binding && binding.scope !== this.deps.scope()) this.disconnect(owner)
      return { success: false, disconnected: true, error: '微信连接已失效，请重新连接当前会话' }
    }
    if (binding.busy || this.submitting || this.connecting) return { success: false, error: '正在连接微信或提交消息，请稍候' }
    if (binding.statusFailures > 0) return { success: false, recovering: true, error: '正在等待微信窗口恢复，文字已保留' }
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.requestId) || binding.requests.has(input.requestId)) return { success: false, error: '此发送请求已处理，请勿重复提交' }
    if (typeof input.text !== 'string' || !input.text.trim() || input.text.includes('\0') || Buffer.byteLength(input.text, 'utf8') > 10000) return { success: false, error: '消息不能为空，最多 10000 个 UTF-8 字节' }
    if (binding.requests.size >= 1000) { this.disconnect(owner); return { success: false, disconnected: true, error: '请重新连接微信后继续发送' } }
    binding.requests.add(input.requestId)
    binding.busy = true
    this.submitting = true
    try {
      const result = await binding.helper.request('send', input.text)
      if ((result.uncertain || result.disconnected) && this.connections.get(owner) === binding) this.disconnect(owner)
      else if (result.recovering) binding.statusFailures = Math.max(1, binding.statusFailures)
      return result
    } catch { if (this.connections.get(owner) === binding) this.disconnect(owner); return { success: false, uncertain: true, disconnected: true, error: '提交结果未知，请到微信核对，勿重复发送' } }
    finally { binding.busy = false; this.submitting = false }
  }
}

/** Fixed, hash-checked bundled helper; all message contents stay in anonymous pipes. */
export function createWeChatSenderTransport(): SenderTransport {
  if(process.env.WEFLOW_SYNTHETIC_TEST==='1') return {close(){},async request(){return {success:false,error:'合成测试账号不连接真实微信'}}}
  const executable = resolveBundledRebuildComponent('sender')
  if (!executable) throw Error('微信发送组件缺失或校验失败，请完整解压新版程序')
  const child = spawn(executable, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }) as ChildProcessWithoutNullStreams & { once(event: string, listener: () => void): unknown }
  return createWeChatSenderPipe(child)
}

type PipeOptions = {
  grantForeground?: typeof grantSenderForeground
  acquireFocus?: typeof acquireSenderFocusGuard
  stopChild?: () => void
  schedule?: typeof setTimeout
  cancel?: typeof clearTimeout
}

/** Serialize the helper's single input loop; queue time is not execution time. */
export function createWeChatSenderPipe(child: ChildProcessWithoutNullStreams & { once(event: string, listener: () => void): unknown }, options: PipeOptions = {}): SenderTransport {
  const schedule = options.schedule || setTimeout, cancel = options.cancel || clearTimeout
  const acquireFocus = options.acquireFocus || acquireSenderFocusGuard
  const grantForeground = options.grantForeground || grantSenderForeground
  type Request = { id: number; method: 'connect'|'send'|'status'; value: string; allowSelection: boolean; prepareBackground: boolean; sent: boolean; promise: Promise<Result>; resolve(value: Result): void; timer?: ReturnType<typeof setTimeout>; releaseFocus?: () => void }
  let sequence = 0, buffer = '', closed = false, helperPid: number | undefined
  let active: Request | undefined
  const queue: Request[] = []
  const pending = new Map<number, Request>()
  let startupTimer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    if (closed) return
    closed = true
    if (startupTimer) cancel(startupTimer)
    // A one-file helper has a launcher and a worker. Stop both on cancellation
    // so a timed-out accessibility request cannot submit a stale draft later.
    if (options.stopChild) options.stopChild()
    else if (process.platform === 'win32' && child.pid && child.exitCode === null) {
      execFile('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => { if (child.exitCode === null) child.kill() })
    } else child.kill()
    for (const request of pending.values()) {
      if (request.timer) cancel(request.timer)
      request.releaseFocus?.()
      const uncertain = request.method === 'send' && request.sent
      request.resolve({ success: false, disconnected: true, uncertain, error: uncertain ? '提交结果未知，请到微信核对，勿重复发送' : request.method === 'send' ? '微信连接已停止，本次未发送，文字已保留' : '微信连接组件已停止' })
    }
    pending.clear()
    queue.length = 0
    active = undefined
  }
  const pump = () => {
    if (closed || helperPid === undefined || active) return
    const request = queue.shift()
    if (!request) return
    const focus = request.method === 'send' ? acquireFocus() : null
    if (request.method === 'send' && !focus) {
      pending.delete(request.id)
      request.resolve({ success: false, error: '无法保持当前窗口焦点，本次未发送。请在 oOo 窗口中重试' })
      pump()
      return
    }
    request.releaseFocus = focus?.release
    active = request
    request.timer = schedule(stop, 20000)
    const allowSelection = request.method === 'connect' && request.allowSelection && grantForeground(helperPid)
    request.sent = true
    const payload = request.method === 'connect'
      ? { chat: request.value, allowSelection, ...(request.prepareBackground && !request.allowSelection ? { prepareBackground: true } : {}) }
      : request.method === 'send' ? { text: request.value, foregroundWindow: focus!.window } : {}
    try {
      child.stdin.write(JSON.stringify({ id: request.id, method: request.method, ...payload }) + '\n', error => { if (error) stop() })
    } catch { stop() }
  }
  startupTimer = schedule(stop, 20000)
  child.once('error', stop); child.once('exit', stop)
  child.stdin.on('error', stop)
  child.stderr.resume()
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', chunk => {
    buffer += chunk
    if (buffer.length > 128 * 1024) { stop(); return }
    let newline
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline); buffer = buffer.slice(newline + 1)
      try {
        const result = JSON.parse(line)
        if (result.ready === true) {
          if (!Number.isInteger(result.processId) || result.processId <= 0 || result.processId >= 0xffffffff || helperPid !== undefined) { stop(); return }
          helperPid = result.processId
          if (startupTimer) cancel(startupTimer)
          pump()
          continue
        }
        const request = pending.get(result.id)
        if (!request) continue
        if (request !== active || !request.sent) { stop(); return }
        // A one-file helper runs in a child of its launcher; child.pid is not
        // necessarily the process that needs foreground permission.
        if (request.method === 'connect' && result.success === true && result.processId !== undefined && result.processId !== helperPid) { stop(); return }
        if (request.timer) cancel(request.timer)
        request.releaseFocus?.(); pending.delete(result.id); active = undefined
        const reason = result.reason === 'window-unavailable' || result.reason === 'controls-unavailable' || result.reason === 'conversation-mismatch' ? result.reason : undefined
        const error = typeof result.error === 'string' ? result.error : undefined
        request.resolve({ success: result.success === true, uncertain: result.uncertain === true, disconnected: result.disconnected === true, recovering: result.recovering === true, foregroundPreserved: result.foregroundPreserved === true, message: typeof result.message === 'string' ? result.message : undefined, error, reason })
        if (result.disconnected === true) { stop(); return }
        if (request.method === 'status' && result.success !== true) {
          // A send queued behind an unhealthy read has not touched WeChat.
          // Refuse it clearly instead of starting native input in a stale chat.
          for (let index = queue.length - 1; index >= 0; index--) {
            const waiting = queue[index]
            if (waiting.method !== 'send') continue
            queue.splice(index, 1); pending.delete(waiting.id)
            waiting.resolve({ success: false, recovering: true, uncertain: false, reason, error: error || '微信窗口尚未恢复，本次未发送，文字已保留' })
          }
        }
        pump()
      } catch { stop(); return }
    }
  })
  return { close: stop, request(method, value, options) {
    if (closed) return Promise.resolve({ success: false, disconnected: true, error: '微信发送组件已停止，请重新连接' })
    if (method === 'status') {
      const existing = [...pending.values()].find(request => request.method === 'status')
      if (existing) return existing.promise
    }
    let resolve!: (value: Result) => void
    const promise = new Promise<Result>(done => { resolve = done })
    const request: Request = {
      id: ++sequence, method, value, allowSelection: options?.allowSelection === true,
      prepareBackground: options?.prepareBackground === true, sent: false, promise, resolve
    }
    pending.set(request.id, request)
    queue.push(request)
    pump()
    return promise
  } }
}
