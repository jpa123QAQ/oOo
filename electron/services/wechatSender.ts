import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { resolveBundledRebuildComponent } from './bundledRebuildComponents'

type UnavailableReason = 'window-unavailable' | 'composer-not-exposed' | 'controls-unavailable' | 'conversation-mismatch'
type ConnectionMode = 'direct' | 'draft' | 'window'
type Result = { success: boolean; canvas?: boolean; matchingDraft?: boolean; error?: string; message?: string; uncertain?: boolean; disconnected?: boolean; recovering?: boolean; token?: string; foregroundPreserved?: boolean; reason?: UnavailableReason; mode?: ConnectionMode }
type Attachment = { path: string; kind: 'image' | 'file'; size: number; mtime: number }
type ConnectOptions = { warmToken?: string; confirmDraft?: boolean; allowSelection?: boolean; attachment?: Attachment }
type SenderMethod = 'connect' | 'send' | 'status'
export type SenderTransport = {
  request(method: SenderMethod, value: string, options?: ConnectOptions): Promise<Result>
  alive?(): boolean
  close(): void
}
type Dependencies = {
  scope(): string | null
  sessions(): Promise<Array<{ username: string; displayName?: string; ambiguous?: boolean }>>
  open(): SenderTransport
}
type ConnectionAttempt = {
  owner: number; scope: string; session: string; passive: boolean; helper?: SenderTransport
  probe?: { chat: string; result: Promise<Result> }
}
type IdleSender = { owner: number; scope: string; helper: SenderTransport; timer: ReturnType<typeof setTimeout> }
const isDraft = (text: unknown): text is string =>
  typeof text === 'string' && Boolean(text.trim()) && !text.includes('\0') && Buffer.byteLength(text, 'utf8') <= 10000

/** A binding belongs to one renderer, account and conversation. Nothing retries a send. */
export class WeChatSendCoordinator {
  private attachments = new Map<number, { id: string; scope: string; session: string; file: Attachment }>()
  async pick(owner: number, session: string, kind: 'image' | 'file', choose: () => Promise<string | undefined>) {
    const scope = this.deps.scope()
    if (!scope || !session || !['image', 'file'].includes(kind)) return { error: '请先连接聊天账号。' }
    try {
      const path = await choose()
      if (!path) return {}
      if (!/^[a-z]:[\\/]/i.test(path) || /[:\0]/.test(path.slice(2)) || /\.(lnk|url)$/i.test(path)) return { error: '请选取本机文件。' }
      const info = await lstat(path)
      if (!info.isFile() || !info.size || info.size > 1024 ** 3) return { error: '请选择非空且不超过 1 GB 的文件。' }
      if (kind === 'image' && !/^\.(png|jpe?g|bmp|gif|webp)$/i.test(extname(path))) return { error: '请选择支持的图片格式。' }
      if (this.deps.scope() !== scope) return { error: '账号已切换，请重新选择。' }
      const id = randomUUID()
      this.attachments.set(owner, {id, scope, session, file: {kind, path, size: info.size, mtime: info.mtimeMs}})
      return { id, kind, name: basename(path), size: info.size }
    } catch { return { error: '无法读取附件，请重新选择。' } }
  }
  clearAttachment(owner: number, id?: string) {
    if (!id || this.attachments.get(owner)?.id === id) this.attachments.delete(owner)
  }
  private connections = new Map<number, { session: string; scope: string; token: string; chat: string; verifiedAt: number; canvas: boolean; helper: SenderTransport; mode: ConnectionMode; busy: boolean; lastFailure?: Result; requests: Set<string>; checking?: Promise<Result> }>()
  private submitting = false
  private connecting?: ConnectionAttempt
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
    const timer = setTimeout(() => this.removeIdle()?.helper.close(), 90_000)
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
    this.attachments.clear()
    if (this.connecting) this.disconnect(this.connecting.owner)
    for (const owner of this.connections.keys()) this.disconnect(owner)
    this.removeIdle()?.helper.close()
  }
  async status(owner: number, input: { session?: unknown; token?: unknown }): Promise<Result> {
    const binding = this.connections.get(owner)
    if (!binding || binding.scope !== this.deps.scope() || binding.session !== input?.session || binding.token !== input?.token) return { success: false, disconnected: true, error: '微信连接已失效，将自动重新连接' }
    if (binding.busy || this.submitting || this.connecting) return binding.lastFailure ?? { success: true }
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
      if (binding.busy || this.submitting || this.connecting) return binding.lastFailure ?? { success: true }
      if (result.success) {
        binding.lastFailure = undefined
        if (!result.mode || result.mode === 'direct') binding.verifiedAt = performance.now()
        return result
      }
      // A hidden, minimized or rebuilt conversation is not a dead helper.
      // Keep the account-bound token for read-only recovery, with sending gated.
      if (!result.disconnected) {
        binding.lastFailure = { ...result, recovering: true, error: result.error || '正在等待微信窗口恢复，连接将自动复查' }
        return binding.lastFailure
      }
      this.disconnect(owner)
      return { ...result, disconnected: true }
    } catch {
      if (this.connections.get(owner) === binding && (binding.busy || this.submitting || this.connecting)) return binding.lastFailure ?? { success: true }
      if (this.connections.get(owner) === binding && !binding.busy) this.disconnect(owner)
      return { success: false, disconnected: true, error: '微信连接已停止，将自动重新连接' }
    }
  }
  async connect(owner: number, session: unknown, options?: ConnectOptions): Promise<Result> {
    const running = this.connecting
    const supersede = options?.allowSelection && running?.owner === owner && running.passive
    if (this.submitting || (running && !supersede)) return { success: false, error: '正在连接微信或提交消息，请稍候' }
    const scope = this.deps.scope()
    if (!scope) return { success: false, error: '请先连接并解锁聊天数据库' }
    if (typeof session !== 'string' || !session || session.length > 256) return { success: false, error: '会话无效' }
    const previous = this.connections.get(owner)
    const same = previous && previous.scope === scope && previous.session === session && previous.mode === 'direct'
    const attempt: ConnectionAttempt = { owner, scope, session, passive: options?.allowSelection === false }
    // Enter can race the read-only warmup while Python/UIA is initializing.
    // Transfer the process, not an old recipient lookup or a submission.
    const takeover = supersede && running.scope === scope && running.session === session &&
      running.helper && running.probe && running.helper.alive?.() !== false
      ? { helper: running.helper, probe: running.probe } : undefined
    if (supersede) {
      if (takeover) running.helper = undefined
      this.disconnect(owner)
    }
    // Do not kill a healthy worker just because focus started a concurrent status read.
    // Its serialized pipe will finish that read before accepting the new connection.
    const pendingCheck = same && previous.checking
    if (pendingCheck) {
      this.connections.delete(owner)
      attempt.helper = previous.helper
    } else if (takeover) attempt.helper = takeover.helper
    else this.disconnect(owner, true)
    this.connecting = attempt
    try {
      const sessions = await this.deps.sessions(), selected = sessions.find(item => item.username === session)
      if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
      if (!selected) throw Error('当前账号中未找到此会话')
      const chat = (selected.displayName || selected.username).trim()
      if (selected.ambiguous || sessions.filter(item => (item.displayName || item.username).trim() === chat).length !== 1) throw Error('存在同名会话，无法唯一核对微信接收对象')

      const idle = attempt.helper ? {owner, scope, helper:attempt.helper} : this.removeIdle()
      const canReuse = idle?.owner === owner && idle.scope === scope && idle.helper.alive?.() !== false
      if (!canReuse) idle?.helper.close()
      let helper = canReuse ? idle.helper : this.deps.open()
      attempt.helper = helper
      // Keep the current recipient lookup and the helper's mandatory title, window,
      // draft and button checks at send time. Only elide the redundant discovery.
      const warm = same && !pendingCheck && options?.allowSelection && previous.token === options.warmToken &&
        previous.chat === chat && previous.requests.size < 1000 && !previous.lastFailure && canReuse && previous.helper === helper &&
        performance.now() - previous.verifiedAt < 12_000
      // A read-only canvas probe can validate the open chat but never select
      // another one. Refresh its target on an explicit action before passing
      // the draft, even when a focus check recently saw the right window.
      let ready = Boolean(warm)
      let canvas = Boolean(warm && previous?.canvas)
      if (takeover && helper === takeover.helper) {
        // Never queue an explicit operation behind a stalled passive probe.
        let timer: ReturnType<typeof setTimeout> | undefined
        const probe = await Promise.race([
          takeover.probe.result.catch(() => undefined),
          new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 400) })
        ]).finally(() => clearTimeout(timer))
        if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
        if (!probe || probe.disconnected || helper.alive?.() === false) {
          helper.close()
          helper = this.deps.open()
          attempt.helper = helper
        } else {
          ready = takeover.probe.chat === chat && probe.success && probe.mode === 'direct' && !probe.uncertain
          canvas = ready && probe.canvas === true
        }
      }
      if (ready && canvas) {
        // Verify the exact bound window rather than enumerating every top-level
        // application again. If the chat changed, only an explicit connection
        // may select it anew, still before the helper receives any content.
        const check = await helper.request('status', '')
        if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
        if (check.uncertain) return { ...check, success: false }
        ready = check.success && !check.disconnected && check.mode === 'direct'
      }
      const discovery: Promise<Result> = ready ? Promise.resolve({success:true, mode:'direct', canvas}) : helper.request('connect', chat, options)
      if (attempt.passive) attempt.probe = { chat, result: discovery }
      let result = await discovery
      // An idle process can exit between messages. Only reconnect before the
      // draft is transferred, and only for the same live account and owner.
      if (!result.success && result.disconnected && !result.uncertain && (canReuse || !result.reason) &&
          scope === this.deps.scope() && this.connecting === attempt) {
        helper.close()
        helper = this.deps.open()
        attempt.helper = helper
        result = await helper.request('connect', chat, options)
      }
      // A rebuilt Qt window may temporarily have no editor. Probe once more
      // without selecting a chat or passing a draft to the helper.
      if (!result.success && !result.disconnected && !result.uncertain && options?.allowSelection &&
          result.reason === 'composer-not-exposed' && helper.alive?.() !== false) {
        await new Promise(resolve => setTimeout(resolve, 145))
        if (scope === this.deps.scope() && this.connecting === attempt) {
          result = await helper.request('connect', chat, {allowSelection:false})
        }
      }
      if (scope !== this.deps.scope() || this.connecting !== attempt) return { success: false, error: '会话已切换，请重新连接' }
      if (!result.success) {
        if (result.reason && !result.disconnected) {
          this.keepIdle(owner, scope, helper)
          attempt.helper = undefined
        }
        return result
      }
      const token = randomUUID()
      const mode = result.mode ?? 'direct'
      this.connections.set(owner, { session, scope, token, chat, canvas: result.canvas === true, verifiedAt: warm && ready ? previous.verifiedAt : performance.now(), helper, mode, busy: false, requests: warm ? previous.requests : new Set() })
      attempt.helper = undefined
      return { success: true, token, mode, ...(result.canvas ? { canvas: true } : {}), message: mode === 'direct' ? '已连接微信 · ' + chat : result.message, foregroundPreserved: result.foregroundPreserved }
    } catch (error) { return { success: false, error: error instanceof Error ? error.message : '连接微信失败' } }
    finally {
      if (this.connecting === attempt) {
        this.connecting = undefined
        attempt.helper?.close()
      }
    }
  }
  async send(owner: number, input: { session?: unknown; token?: unknown; requestId?: unknown; text?: unknown; attachmentId?: unknown; confirmDraft?: unknown }): Promise<Result> {
    const binding = this.connections.get(owner)
    if (!binding || binding.scope !== this.deps.scope() || input?.session !== binding.session || input?.token !== binding.token) {
      if (binding && binding.scope !== this.deps.scope()) this.disconnect(owner)
      return { success: false, disconnected: true, error: '微信连接已失效，请重新连接当前会话' }
    }
    if (binding.busy || this.submitting || this.connecting) return { success: false, error: '正在连接微信或提交消息，请稍候' }
    if (binding.lastFailure) return binding.lastFailure
    if (typeof input.requestId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(input.requestId) || binding.requests.has(input.requestId)) return { success: false, error: '此发送请求已处理，请勿重复提交' }
    let file: Attachment | undefined
    if (input.attachmentId !== undefined) {
      const selected = this.attachments.get(owner)
      if (input.confirmDraft || !selected || selected.id !== input.attachmentId || selected.scope !== binding.scope ||
          selected.session !== binding.session || input.text !== undefined || binding.mode !== 'direct') {
        return { success: false, error: '附件与当前会话不匹配，请重新选择。' }
      }
      file = selected.file
    } else if (!isDraft(input.text)) return { success: false, error: '消息不能为空，最多 10000 个 UTF-8 字节' }
    if (binding.requests.size >= 1000) { this.disconnect(owner); return { success: false, disconnected: true, error: '请重新连接微信后继续发送' } }
    binding.requests.add(input.requestId)
    binding.busy = true
    this.submitting = true
    try {
      const result = file
        ? await binding.helper.request('send', '', {attachment: file})
        : await binding.helper.request('send', input.text as string, input.confirmDraft === true ? {confirmDraft:true} : undefined)
      if (file && (result.success || result.uncertain)) this.clearAttachment(owner, input.attachmentId as string)
      if ((result.uncertain || result.disconnected) && this.connections.get(owner) === binding) this.disconnect(owner)
      else {
        if (result.mode) binding.mode = result.mode
        binding.verifiedAt = result.success ? performance.now() : -Infinity
        binding.lastFailure = result.recovering && result.mode !== 'draft' && result.mode !== 'window' ? result : undefined
      }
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
  stopChild?: () => void
  schedule?: typeof setTimeout
  cancel?: typeof clearTimeout
}

/** Serialize the helper's single input loop; queue time is not execution time. */
export function createWeChatSenderPipe(child: ChildProcessWithoutNullStreams & { once(event: string, listener: () => void): unknown }, options: PipeOptions = {}): SenderTransport {
  const schedule = options.schedule || setTimeout, cancel = options.cancel || clearTimeout
  type Request = { confirmDraft: boolean; id: number; method: SenderMethod; value: string; attachment?: Attachment; allowSelection: boolean; sent: boolean; promise: Promise<Result>; resolve(value: Result): void; timer?: ReturnType<typeof setTimeout> }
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
    active = request
    request.timer = schedule(stop, 20000)
    request.sent = true
    const payload = request.method === 'connect'
      ? { chat: request.value, allowSelection: request.allowSelection }
      : request.method === 'send' ? (request.attachment ? { attachment: request.attachment } : { text: request.value, ...(request.confirmDraft ? {confirmDraft:true} : {}) }) : {}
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
          if (result.protocol !== 2 || !Number.isInteger(result.processId) || result.processId <= 0 || result.processId >= 0xffffffff || helperPid !== undefined) { stop(); return }
          helperPid = result.processId
          if (startupTimer) cancel(startupTimer)
          pump()
          continue
        }
        const request = pending.get(result.id)
        if (!request) continue
        if (request !== active || !request.sent) { stop(); return }
        // Bind responses to the worker that completed the handshake.
        if (result.success === true && result.processId !== undefined && result.processId !== helperPid) { stop(); return }
        if (request.timer) cancel(request.timer)
        pending.delete(result.id); active = undefined
        const reason = result.reason === 'window-unavailable' || result.reason === 'composer-not-exposed' || result.reason === 'controls-unavailable' || result.reason === 'conversation-mismatch' ? result.reason : undefined
        const mode = result.mode === 'direct' || result.mode === 'draft' || result.mode === 'window' ? result.mode : undefined
        const error = typeof result.error === 'string' ? result.error : undefined
        request.resolve({ ...(request.method === 'connect' && result.canvas === true ? {canvas:true} : {}),
          ...(result.matchingDraft === true && request.method==='send' && !request.attachment && !result.success && !result.uncertain && !result.disconnected ? {matchingDraft:true} : {}), success: result.success === true, uncertain: result.uncertain === true, disconnected: result.disconnected === true, recovering: result.recovering === true, foregroundPreserved: result.foregroundPreserved === true, message: typeof result.message === 'string' ? result.message : undefined, error, reason, mode })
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
  return { close: stop, alive: () => !closed && child.exitCode == null, request(method, value, options) {
    if (closed) return Promise.resolve({ success: false, disconnected: true, error: '微信发送组件已停止，请重新连接' })
    if (method === 'status') {
      const existing = [...pending.values()].find(request => request.method === 'status')
      if (existing) return existing.promise
    }
    let resolve!: (value: Result) => void
    const promise = new Promise<Result>(done => { resolve = done })
    const request: Request = {
      id: ++sequence, method, value, confirmDraft: options?.confirmDraft === true, attachment: options?.attachment, allowSelection: options?.allowSelection === true,
      sent: false, promise, resolve
    }
    pending.set(request.id, request)
    queue.push(request)
    pump()
    return promise
  } }
}
