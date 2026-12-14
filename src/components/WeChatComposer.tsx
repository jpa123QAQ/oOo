import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link2, Loader2, Send } from 'lucide-react'
import type { WeChatSenderMode, WeChatSenderReason } from '../types/electron'
import { useShowWeChatComposer } from '../services/useShowWeChatComposer'
import './WeChatComposer.scss'

const encoder = new TextEncoder()
const connectionKeys = new Set(['dbPath', 'decryptKey', 'myAccountId'])
type Connection = { token: string; mode: WeChatSenderMode }

function WeChatComposer({ session, name, onSubmitted }: { session: string; name: string; onSubmitted?: () => void }) {
  const visible = useShowWeChatComposer()
  const [text, setText] = useState('')
  const [connection, setConnection] = useState<Connection>()
  const [reason, setReason] = useState<WeChatSenderReason>()
  const [busy, setBusy] = useState<'connect' | 'send'>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState(false)
  const [uncertain, setUncertain] = useState(false)
  const inFlight = useRef(false)
  const generation = useRef(0)
  const bytes = useMemo(() => encoder.encode(text).length, [text])

  useEffect(() => {
    const unsubscribe = window.electronAPI.config.onChanged(({ key }) => {
      if (!connectionKeys.has(key)) return
      generation.current++
      inFlight.current = false
      setText('')
      setConnection(undefined)
      setReason(undefined)
      setBusy(undefined)
      setUncertain(false)
      setError(false)
      setNotice('账号已切换，请连接当前微信会话。')
      void window.electronAPI.wechatSender.disconnect().catch(() => {})
    })
    return () => {
      generation.current++
      inFlight.current = false
      unsubscribe()
      void window.electronAPI.wechatSender.disconnect(true).catch(() => {})
    }
  }, [session])

  const connectOrSend = async (send: boolean) => {
    if (!visible || inFlight.current || (send && (uncertain || !text.trim() || bytes > 10000))) return
    const current = ++generation.current
    const isCurrent = () => generation.current === current
    inFlight.current = true
    setBusy(send ? 'send' : 'connect')
    setError(false)
    let sentRequest = false
    try {
      // Connections may outlive their native window. Bind again on the user's
      // action, before handing over any text. Never retry a submission.
      setNotice('正在后台核对微信会话…')
      setConnection(undefined)
      const connected = await window.electronAPI.wechatSender.connect(session, true)
      if (!isCurrent()) return
      const active: Connection | undefined = connected.success && connected.token
        ? { token: connected.token, mode: connected.mode ?? 'direct' } : undefined
      setConnection(active)
      setReason(connected.reason)
      if (active?.mode === 'direct') setUncertain(false)
      setNotice(connected.message || connected.error || '暂时无法连接微信。')
      setError(!active)
      if (!send || active?.mode !== 'direct') return
      setNotice('正在后台提交给微信…')
      sentRequest = true
      const result = await window.electronAPI.wechatSender.send({ session, token: active.token, requestId: crypto.randomUUID(), text })
      if (!isCurrent()) return
      setReason(result.reason)
      setNotice(result.message || result.error || '未能提交消息。')
      setError(!result.success)
      if (result.success) {
        if (result.mode) setConnection({ token: active.token, mode: result.mode })
        setText('')
        window.dispatchEvent(new Event('wechat-message-submitted'))
        try { onSubmitted?.() } catch (error) { console.error('微信消息已提交，刷新回调失败', error) }
      } else {
        setUncertain(result.uncertain === true)
        if (result.uncertain || result.disconnected) setConnection(undefined)
        else if (result.mode === 'draft' || result.mode === 'window') setConnection({ token: active.token, mode: result.mode })
        else if (result.recovering || result.reason) setConnection(undefined)
      }
    } catch {
      if (!isCurrent()) return
      setConnection(undefined)
      setReason(undefined)
      setError(true)
      setUncertain(sentRequest)
      setNotice(sentRequest ? '提交结果待核对，请勿重复发送。' : '暂时无法连接微信，草稿已保留。')
    } finally {
      if (isCurrent()) {
        inFlight.current = false
        setBusy(undefined)
      }
    }
  }

  if (!visible) return null

  const ready = connection?.mode === 'direct'
  const mismatch = !ready && !uncertain && reason === 'conversation-mismatch'
  const status = uncertain ? '发送结果待核对'
    : busy === 'connect' ? '正在核对收件人'
    : ready ? '已连接微信 · 后台发送'
    : mismatch ? '需要核对收件人'
    : reason === 'composer-not-exposed' ? '微信未提供发送控件'
    : connection || reason === 'controls-unavailable'
      ? '微信后台发送暂不可用' : '微信未连接'
  return <section className="wechat-composer" aria-label="微信文字发送">
    <div className="composer-surface">
      <div className="composer-top">
        <span className={`composer-status ${ready ? 'connected' : ''}`}><i />{status}</span>
        <span className="composer-target" title={name}>发给 {name}</span>
        <button type="button" className="composer-connect" disabled={Boolean(busy)} onClick={() => void connectOrSend(false)}>
          {busy === 'connect' ? <Loader2 size={13} className="spin" /> : <Link2 size={13} />}
          {uncertain ? '核对后重新连接' : mismatch ? '重新核对' : reason === 'composer-not-exposed' ? '重新检测' : connection ? '重新连接' : '连接微信'}
        </button>
      </div>
      <textarea aria-label="发送到微信的文字" value={text} readOnly={busy === 'send'}
        placeholder={mismatch ? '文字将保留在这里，核对收件人后可发送' : '输入文字，Enter 发送'} maxLength={10000} onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (!event.repeat && text.trim()) void connectOrSend(true)
        }} />
      <div className="composer-bottom">
        <p role="status" className={error && !mismatch ? 'error' : ''}>{bytes > 10000 ? '文字超过 10000 字节，请缩短消息。' : notice || '发送前会在本机核对微信会话，必要时识别当前聊天窗口。'}</p>
        <div className="composer-actions">
          <button type="button" className="composer-send" disabled={uncertain || Boolean(busy) || !text.trim() || bytes > 10000} onClick={() => void connectOrSend(true)}>
            {busy === 'send' ? <Loader2 size={15} className="spin" /> : <Send size={15} />}发送
          </button>
        </div>
      </div>
    </div>
  </section>
}

export default memo(WeChatComposer)
