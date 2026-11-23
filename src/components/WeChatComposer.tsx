import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Copy, Link2, Loader2, Send, Unplug } from 'lucide-react'
import type { WeChatSenderReason } from '../types/electron'
import './WeChatComposer.scss'

const encoder = new TextEncoder()
type ConnectionMode = 'automatic' | 'background' | 'locate'

function WeChatComposer({ session, name, onSubmitted }: { session: string; name: string; onSubmitted?: () => void }) {
  const [text, setText] = useState('')
  const [token, setToken] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState<'connect' | 'send' | null>(null)
  const [notice, setNotice] = useState('正在为当前会话自动连接微信…')
  const [error, setError] = useState(false)
  const [reason, setReason] = useState<WeChatSenderReason>()
  const [uncertain, setUncertain] = useState(false)
  const [copied, setCopied] = useState(false)
  const draft = useRef(text)
  draft.current = text
  const connection = useRef({ token: '', ready: false })
  const inFlight = useRef(false), generation = useRef(0), mounted = useRef(true), paused = useRef(false)
  const connectionAttempt = useRef<{ mode: ConnectionMode; promise: Promise<string> } | null>(null)
  const lastConnectReason = useRef<WeChatSenderReason | undefined>(undefined)
  const connectRef = useRef<(mode?: ConnectionMode) => Promise<string>>(async () => '')
  const scheduleRef = useRef<(delay: number) => void>(() => {})
  const bytes = useMemo(() => encoder.encode(text).length, [text])

  const updateConnection = (nextToken: string, nextReady: boolean) => {
    connection.current = { token: nextToken, ready: nextReady }
    setToken(nextToken)
    setReady(nextReady)
  }

  useEffect(() => {
    mounted.current = true
    paused.current = false
    inFlight.current = false
    connectionAttempt.current = null
    updateConnection('', false)
    setError(false)
    setReason(undefined)
    setUncertain(false)
    setCopied(false)
    setBusy(null)
    setNotice('正在为当前会话自动连接微信…')
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false, checking = false, attempts = 0
    const schedule = (delay: number) => {
      clearTimeout(timer)
      if (!cancelled && !paused.current && document.visibilityState !== 'hidden') timer = setTimeout(() => void tick(), delay)
    }
    scheduleRef.current = schedule
    const startConnection = async (mode: ConnectionMode) => {
      const manual = mode !== 'automatic'
      if (cancelled || inFlight.current || (!manual && connection.current.token)) return ''
      let retryDelay = 5000
      lastConnectReason.current = undefined
      inFlight.current = true
      setBusy('connect')
      if (manual || attempts === 0) {
        setError(false)
        setNotice('正在核对微信会话与发送控件…')
      }
      if (manual) {
        updateConnection('', false)
        setUncertain(false)
      }
      const current = ++generation.current
      try {
        const result = await window.electronAPI.wechatSender.connect(session, mode === 'locate', mode === 'background')
        if (cancelled || current !== generation.current) return ''
        const nextToken = result.success ? result.token || '' : ''
        updateConnection(nextToken, Boolean(nextToken))
        attempts = nextToken ? 0 : attempts + 1
        lastConnectReason.current = result.reason
        setReason(result.reason)
        if (result.reason === 'controls-unavailable') retryDelay = 30000
        setNotice(result.message || result.error || '未能连接微信，将自动重试')
        setError(!nextToken)
        return nextToken
      } catch {
        if (!cancelled && current === generation.current) {
          attempts++
          updateConnection('', false)
          setNotice('连接微信失败，将自动重试')
          setError(true)
        }
        return ''
      } finally {
        if (!cancelled && current === generation.current) {
          inFlight.current = false
          setBusy(null)
          const backoff = [5000, 15000, 30000][Math.min(Math.max(attempts - 1, 0), 2)]
          schedule(connection.current.token ? 5000 : Math.max(backoff, retryDelay))
        }
      }
    }
    const connect = (mode: ConnectionMode = 'automatic') => {
      if (connectionAttempt.current) return connectionAttempt.current.promise
      const attempt = { mode, promise: startConnection(mode) }
      connectionAttempt.current = attempt
      void attempt.promise.finally(() => {
        if (connectionAttempt.current === attempt) connectionAttempt.current = null
      })
      return attempt.promise
    }
    const tick = async () => {
      if (cancelled || paused.current) return
      if (document.visibilityState === 'hidden') return
      if (inFlight.current || checking) { schedule(1000); return }
      if (!connection.current.token) { await connect(); return }
      checking = true
      const current = generation.current
      let statusDelay = 5000
      try {
        const result = await window.electronAPI.wechatSender.status({ session, token: connection.current.token })
        if (cancelled || current !== generation.current || inFlight.current) return
        if (result.success) {
          if (!connection.current.ready) {
            updateConnection(connection.current.token, true)
            setReason(undefined)
            setNotice('微信连接已恢复')
            setError(false)
          }
        } else if (result.recovering) {
          updateConnection(connection.current.token, false)
          setReason(result.reason)
          setNotice(result.error || '正在等待微信窗口恢复…')
          setError(result.reason === 'controls-unavailable')
          if (result.reason === 'controls-unavailable') statusDelay = 30000
        } else {
          updateConnection('', false)
          setReason(result.reason)
          setNotice(result.error || '微信连接已停止，将自动重新连接')
          setError(true)
        }
      } catch {
        if (!cancelled && current === generation.current && !inFlight.current) {
          updateConnection('', false)
          setNotice('微信连接已停止，将自动重新连接')
          setError(true)
        }
      } finally {
        checking = false
        if (!cancelled && current === generation.current) schedule(connection.current.token ? statusDelay : 750)
      }
    }
    connectRef.current = connect
    const visible = () => { if (document.visibilityState === 'hidden') clearTimeout(timer); else schedule(50) }
    const unsubscribe = window.electronAPI.config.onChanged(({ key }) => {
      if (!['dbPath', 'decryptKey', 'myAccountId'].includes(key)) return
      generation.current++
      updateConnection('', false)
      inFlight.current = false
      connectionAttempt.current = null
      setBusy(null)
      setReason(undefined)
      setUncertain(false)
      setNotice('账号配置已更新，正在重新连接微信…')
      void window.electronAPI.wechatSender.disconnect()
      schedule(150)
    })
    schedule(80)
    window.addEventListener('focus', visible)
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener('focus', visible)
      document.removeEventListener('visibilitychange', visible)
      mounted.current = false
      connectionAttempt.current = null
      generation.current++
      unsubscribe()
      void window.electronAPI.wechatSender.disconnect(true)
    }
  }, [session])

  const send = async () => {
    if ((inFlight.current && !connectionAttempt.current) || uncertain || !text.trim() || bytes > 10000) return
    let sendToken = connection.current.token
    if (!connection.current.ready || !sendToken) {
      // This attempt belongs to the explicit click/Enter and to its exact
      // draft. Connecting alone, retry timers and account changes never send.
      const pending = connectionAttempt.current
      let expected = generation.current + (pending ? 0 : 1)
      const currentDraft = () => generation.current === expected && mounted.current && draft.current === text
      paused.current = false
      sendToken = await (pending?.promise || connectRef.current('background'))
      if (!currentDraft()) return
      if (!sendToken && pending?.mode === 'automatic' && lastConnectReason.current === 'window-unavailable') {
        expected++
        sendToken = await connectRef.current('background')
      }
      if (!sendToken || !currentDraft()) return
    }
    if (inFlight.current || connection.current.token !== sendToken || !connection.current.ready) return
    inFlight.current = true
    setBusy('send')
    setError(false)
    const current = generation.current
    try {
      const result = await window.electronAPI.wechatSender.send({ session, token: sendToken, requestId: crypto.randomUUID(), text })
      if (!mounted.current || current !== generation.current) return
      setNotice(result.message || result.error || '未能提交消息')
      setError(!result.success)
      setReason(result.reason)
      if (result.success) {
        setText('')
        setCopied(false)
        window.dispatchEvent(new Event('wechat-message-submitted'))
        // A refresh callback failure cannot undo an already confirmed send.
        // Keep it outside the transport failure handling to prevent false
        // "unknown result" warnings and a subsequent duplicate manual send.
        try { onSubmitted?.() } catch (error) { console.error('微信消息已提交，刷新回调失败', error) }
      } else if (result.uncertain) {
        setUncertain(true)
        paused.current = true
        updateConnection('', false)
      } else if (result.recovering) {
        updateConnection(connection.current.token, false)
        scheduleRef.current(result.reason === 'controls-unavailable' ? 30000 : 1000)
      } else if (result.disconnected) {
        updateConnection('', false)
        scheduleRef.current(750)
      }
    } catch {
      if (mounted.current && current === generation.current) {
        paused.current = true
        setUncertain(true)
        updateConnection('', false)
        setNotice('提交结果未知，请到微信核对，勿重复发送')
        setError(true)
      }
    } finally {
      if (mounted.current && current === generation.current) { inFlight.current = false; setBusy(null) }
    }
  }

  const reconnect = (allowSelection = false) => {
    paused.current = false
    void connectRef.current(allowSelection ? 'locate' : 'background')
  }

  const copyDraft = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setNotice('复制失败，可选中草稿后按 Ctrl+C。')
      setError(true)
    }
  }

  const status = ready ? '已连接微信'
    : reason === 'controls-unavailable' ? '暂无法读取微信发送控件'
      : token ? '微信连接恢复中' : '微信未连接'

  return <section className="wechat-composer" aria-label="微信文字发送">
    <div className="composer-surface">
      <div className="composer-top">
        <span className={`composer-status ${ready ? 'connected' : ''}`}><i/>{status}</span>
        <span className="composer-target" title={name}>发给 {name}</span>
        {ready
          ? <button type="button" className="composer-connect" disabled={!!busy} onClick={() => {
            paused.current = true
            generation.current++
            updateConnection('', false)
            void window.electronAPI.wechatSender.disconnect()
            setNotice('已暂停自动连接')
          }}><Unplug size={13}/>断开</button>
          : <button type="button" className="composer-connect" onClick={() => reconnect()} disabled={!!busy} title="在后台尝试连接微信">
            {busy === 'connect' ? <Loader2 size={13} className="spin"/> : <Link2 size={13}/>}
            {reason === 'window-unavailable' ? '后台连接' : '重新连接'}
          </button>}
      </div>
      <textarea aria-label="发送到微信的文字" value={text} disabled={busy === 'send'} placeholder={ready ? '输入文字，Enter 发送，Shift + Enter 换行' : '输入文字，发送时自动连接微信'} maxLength={10000} onChange={event => { draft.current = event.target.value; setText(event.target.value); setCopied(false) }} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) { event.preventDefault(); if (!event.repeat) void send() } }}/>
      <div className="composer-bottom">
        <p role="status" className={error ? 'error' : ''}>{bytes > 10000 ? '文字超过 10000 字节，请缩短消息' : notice}</p>
        <div className="composer-actions">
          {reason === 'conversation-mismatch' && <button type="button" className="composer-secondary" disabled={!!busy} title="打开微信并定位所选会话" onClick={() => reconnect(true)}>在微信中定位</button>}
          {(!ready || error) && !uncertain && Boolean(text.trim()) && <button type="button" className="composer-secondary composer-copy" disabled={busy === 'send'} onClick={() => void copyDraft()}><Copy size={13}/>{copied ? '已复制' : '复制草稿'}</button>}
          <button type="button" className="composer-send" disabled={uncertain || busy === 'send' || !text.trim() || bytes > 10000} onClick={() => void send()}>{busy === 'send' ? <Loader2 size={15} className="spin"/> : <Send size={15}/>}发送</button>
        </div>
      </div>
    </div>
  </section>
}

export default memo(WeChatComposer)
