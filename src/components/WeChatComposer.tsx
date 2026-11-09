import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link2, Loader2, Send, Unplug } from 'lucide-react'
import './WeChatComposer.scss'

const encoder = new TextEncoder()

function WeChatComposer({ session, name, onSubmitted }: { session: string; name: string; onSubmitted?: () => void }) {
  const [text, setText] = useState('')
  const [token, setToken] = useState('')
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState<'connect' | 'send' | null>(null)
  const [notice, setNotice] = useState('正在为当前会话自动连接微信…')
  const [error, setError] = useState(false)
  const connection = useRef({ token: '', ready: false })
  const inFlight = useRef(false), generation = useRef(0), mounted = useRef(true), paused = useRef(false)
  const connectRef = useRef<() => Promise<void>>(async () => {})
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
    updateConnection('', false)
    setError(false)
    setBusy(null)
    setNotice('正在为当前会话自动连接微信…')
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelled = false, checking = false, attempts = 0
    const schedule = (delay: number) => {
      clearTimeout(timer)
      if (!cancelled && !paused.current && document.visibilityState !== 'hidden') timer = setTimeout(() => void tick(), delay)
    }
    scheduleRef.current = schedule
    const connect = async () => {
      if (cancelled || inFlight.current || connection.current.token) return
      inFlight.current = true
      setBusy('connect')
      setError(false)
      setNotice('正在核对微信会话与发送控件…')
      const current = ++generation.current
      try {
        const result = await window.electronAPI.wechatSender.connect(session)
        if (cancelled || current !== generation.current) return
        const nextToken = result.success ? result.token || '' : ''
        updateConnection(nextToken, Boolean(nextToken))
        attempts = nextToken ? 0 : attempts + 1
        setNotice(result.message || result.error || '未能连接微信，将自动重试')
        setError(!nextToken)
      } catch {
        if (!cancelled && current === generation.current) {
          attempts++
          updateConnection('', false)
          setNotice('连接微信失败，将自动重试')
          setError(true)
        }
      } finally {
        if (!cancelled && current === generation.current) {
          inFlight.current = false
          setBusy(null)
          schedule(connection.current.token ? 5000 : [5000, 15000, 30000][Math.min(Math.max(attempts - 1, 0), 2)])
        }
      }
    }
    const tick = async () => {
      if (cancelled || paused.current) return
      if (document.visibilityState === 'hidden') return
      if (inFlight.current || checking) { schedule(1000); return }
      if (!connection.current.token) { await connect(); return }
      checking = true
      const current = generation.current
      try {
        const result = await window.electronAPI.wechatSender.status({ session, token: connection.current.token })
        if (cancelled || current !== generation.current || inFlight.current) return
        if (result.success) {
          if (!connection.current.ready) {
            updateConnection(connection.current.token, true)
            setNotice('微信连接已恢复')
            setError(false)
          }
        } else if (result.recovering) {
          updateConnection(connection.current.token, false)
          setNotice(result.error || '正在等待微信窗口恢复…')
          setError(false)
        } else {
          updateConnection('', false)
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
        if (!cancelled && current === generation.current) schedule(connection.current.token ? 5000 : 750)
      }
    }
    connectRef.current = connect
    const visible = () => { if (document.visibilityState === 'hidden') clearTimeout(timer); else schedule(250) }
    const unsubscribe = window.electronAPI.config.onChanged(({ key }) => {
      if (!['dbPath', 'decryptKey', 'myAccountId'].includes(key)) return
      generation.current++
      updateConnection('', false)
      inFlight.current = false
      setBusy(null)
      setNotice('账号配置已更新，正在重新连接微信…')
      void window.electronAPI.wechatSender.disconnect()
      schedule(650)
    })
    schedule(650)
    window.addEventListener('focus', visible)
    document.addEventListener('visibilitychange', visible)
    return () => {
      cancelled = true
      clearTimeout(timer)
      window.removeEventListener('focus', visible)
      document.removeEventListener('visibilitychange', visible)
      mounted.current = false
      generation.current++
      unsubscribe()
      void window.electronAPI.wechatSender.disconnect()
    }
  }, [session])

  const send = async () => {
    if (inFlight.current || !connection.current.ready || !connection.current.token || !text.trim() || bytes > 10000) return
    inFlight.current = true
    setBusy('send')
    setError(false)
    const current = generation.current
    try {
      const result = await window.electronAPI.wechatSender.send({ session, token: connection.current.token, requestId: crypto.randomUUID(), text })
      if (!mounted.current || current !== generation.current) return
      setNotice(result.message || result.error || '未能提交消息')
      setError(!result.success)
      if (result.success) {
        setText('')
        window.dispatchEvent(new Event('wechat-message-submitted'))
        // A refresh callback failure cannot undo an already confirmed send.
        // Keep it outside the transport failure handling to prevent false
        // "unknown result" warnings and a subsequent duplicate manual send.
        try { onSubmitted?.() } catch (error) { console.error('微信消息已提交，刷新回调失败', error) }
      } else if (result.uncertain) {
        paused.current = true
        updateConnection('', false)
      } else if (result.recovering) {
        updateConnection(connection.current.token, false)
        scheduleRef.current(1000)
      } else if (result.disconnected) {
        updateConnection('', false)
        scheduleRef.current(750)
      }
    } catch {
      if (mounted.current && current === generation.current) {
        paused.current = true
        updateConnection('', false)
        setNotice('提交结果未知，请到微信核对，勿重复发送')
        setError(true)
      }
    } finally {
      if (mounted.current && current === generation.current) { inFlight.current = false; setBusy(null) }
    }
  }

  return <section className="wechat-composer" aria-label="微信文字发送">
    <div className="composer-surface">
      <div className="composer-top"><span className={`composer-status ${ready ? 'connected' : ''}`}><i/>{ready ? '已连接微信' : token ? '微信连接恢复中' : '微信未连接'}</span><span className="composer-target" title={name}>发给 {name}</span>
        {token ? <button type="button" className="composer-connect" disabled={!!busy} onClick={() => { paused.current = true; generation.current++; updateConnection('', false); void window.electronAPI.wechatSender.disconnect(); setNotice('已暂停自动连接') }}><Unplug size={13}/>断开</button> : <button type="button" className="composer-connect" onClick={() => { paused.current = false; void connectRef.current() }} disabled={!!busy}>{busy === 'connect' ? <Loader2 size={13} className="spin"/> : <Link2 size={13}/>}重新连接</button>}
      </div>
      <textarea aria-label="发送到微信的文字" value={text} disabled={busy === 'send'} placeholder={ready ? '输入文字，Enter 发送，Shift + Enter 换行' : '输入文字，连接微信后发送'} maxLength={10000} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229 && ready) { event.preventDefault(); if (!event.repeat) void send() } }}/>
      <div className="composer-bottom"><p role="status" className={error ? 'error' : ''}>{bytes > 10000 ? '文字超过 10000 字节，请缩短消息' : notice}</p><button type="button" className="composer-send" disabled={!ready || !!busy || !text.trim() || bytes > 10000} onClick={() => void send()}>{busy === 'send' ? <Loader2 size={15} className="spin"/> : <Send size={15}/>}发送</button></div>
    </div>
  </section>
}

export default memo(WeChatComposer)
