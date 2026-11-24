import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, Fingerprint, ImagePlus, Loader2, RotateCcw, Send } from 'lucide-react'
import { Avatar } from '../components/Avatar'
import { CLONE_FOLLOW_UP_MS, CLONE_TEXT_LIMIT, CLONE_TURN_LIMIT, type CloneProfile, type CloneTrigger, type CloneTurn } from '../../shared/aiClone'
import { RELATIONSHIP_MODEL_EXCERPTS } from '../../shared/relationshipAnalysis'
import './AiClonePanel.scss'

const sampleDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })

async function makeCloneAvatar(file: File) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
    throw new Error('请选择 3 MB 以内的 PNG、JPEG 或 WebP 图片')
  }
  const image = await createImageBitmap(file)
  try {
    if (image.width * image.height > 24_000_000) throw new Error('图片尺寸过大，请缩小后重试')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 128
    const context = canvas.getContext('2d')
    if (!context) throw new Error('暂时无法读取图片')
    const side = Math.min(image.width, image.height)
    context.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128)
    return canvas.toDataURL('image/png')
  } finally { image.close() }
}

function savedAvatar(key: string) {
  if (!key) return ''
  try {
    const avatar = localStorage.getItem(key) || ''
    return avatar.length < 150_000 && avatar.startsWith('data:image/png;base64,') ? avatar : ''
  } catch { return '' }
}

export default function AiClonePanel({ session, name, avatar, account }: { session: string; name?: string; avatar?: string; account?: string }) {
  const avatarKey = account ? 'ooo.clone-avatar.' + JSON.stringify([account, session]) : ''
  const [profile, setProfile] = useState<CloneProfile>()
  const [selfAvatar, setSelfAvatar] = useState<string>()
  const [customAvatar, setCustomAvatar] = useState(() => savedAvatar(avatarKey))
  const [avatarError, setAvatarError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [approved, setApproved] = useState(false)
  const [proactive, setProactive] = useState(true)
  const [turns, setTurns] = useState<CloneTurn[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<CloneTrigger>()
  const [outgoing, setOutgoing] = useState('')
  const busy = useRef(false)
  const autoRound = useRef(-1)
  const currentRequest = useRef(0)
  const avatarRequest = useRef(0)
  const transcript = useRef<HTMLDivElement>(null)
  const chooser = useRef<HTMLInputElement>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const peerAvatar = customAvatar || avatar
  const peerName = name || '所选好友'

  useEffect(() => {
    let cancelled = false
    setProfile(undefined)
    setLoadError('')
    void window.electronAPI.aiClone.profile(session).then(result => {
      if (cancelled) return
      if (result.success && result.profile) setProfile(result.profile)
      else setLoadError(result.error || '暂时无法读取表达样本')
    }).catch(() => { if (!cancelled) setLoadError('暂时无法读取表达样本') })
    void window.electronAPI.chat.getMyAvatarUrl().then(result => {
      if (!cancelled && result.success) setSelfAvatar(result.avatarUrl)
    }).catch(() => {})
    return () => { cancelled = true; currentRequest.current++ }
  }, [session, revision])

  useEffect(() => () => { void window.electronAPI.aiClone.release().catch(() => {}) }, [session])

  useEffect(() => {
    setCustomAvatar(savedAvatar(avatarKey))
    return () => { avatarRequest.current++ }
  }, [avatarKey])

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }, [turns, pending])

  const ready = Boolean(profile?.aiConfigured && profile.sampleCount && approved)
  const generate = useCallback(async (trigger: CloneTrigger, text = '') => {
    if (!ready || busy.current || (trigger === 'reply' && (!text || text.length > CLONE_TEXT_LIMIT))) return
    const request = ++currentRequest.current
    const input: CloneTurn[] = trigger === 'reply' ? [{ role: 'self', text }] : []
    busy.current = true
    setPending(trigger)
    setOutgoing(text)
    setError('')
    try {
      const history = [...turns.slice(-(CLONE_TURN_LIMIT - input.length)), ...input]
      const result = await window.electronAPI.aiClone.reply(session, history, approved, trigger)
      if (request !== currentRequest.current) return
      const reply = result.reply
      if (result.success && reply) {
        setTurns(previous => [...previous, ...input, { role: 'simulation', text: reply }])
        if (trigger === 'reply') setDraft('')
      } else {
        setError(result.error || '模拟回复暂时不可用')
      }
    } catch {
      if (request === currentRequest.current) setError('模拟回复暂时不可用')
    } finally {
      if (request === currentRequest.current) {
        busy.current = false
        setPending(undefined)
        setOutgoing('')
      }
    }
  }, [approved, ready, session, turns])

  useEffect(() => {
    if (!ready || !proactive || pending || draft.trim() || error) return
    const round = turns.filter(turn => turn.role === 'self').length
    if (autoRound.current === round) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      clearTimeout(timer)
      if (document.visibilityState !== 'visible') return
      timer = setTimeout(() => {
        if (document.visibilityState !== 'visible' || composer.current?.value.trim() || busy.current || autoRound.current === round) return
        autoRound.current = round
        void generate('proactive')
      }, turns.length ? CLONE_FOLLOW_UP_MS : 650)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [draft, error, generate, pending, proactive, ready, turns])

  async function changeAvatar(file: File) {
    const request = ++avatarRequest.current
    setAvatarError('')
    try {
      const image = await makeCloneAvatar(file)
      if (request !== avatarRequest.current) return
      setCustomAvatar(image)
      if (avatarKey) {
        try { localStorage.setItem(avatarKey, image) }
        catch { setAvatarError('头像已更新，本机存储空间不足，退出页面后恢复原头像。') }
      }
    } catch (reason) {
      if (request === avatarRequest.current) setAvatarError(reason instanceof Error ? reason.message : '无法读取这张图片')
    }
  }

  const restoreAvatar = () => {
    avatarRequest.current++
    setCustomAvatar('')
    setAvatarError('')
    try { if (avatarKey) localStorage.removeItem(avatarKey) } catch {}
  }

  const clear = () => {
    setTurns([])
    setDraft('')
    setError('')
    setApproved(false)
    autoRound.current = -1
  }

  const renderTurn = (turn: CloneTurn, key: string | number) => {
    const local = turn.role === 'self'
    return <div className={'clone-turn ' + turn.role} key={key}>
      <Avatar src={local ? selfAvatar : peerAvatar} name={local ? '我' : peerName} size={34} lazy={false} />
      <div><strong>{local ? '你' : 'AI 模拟'}</strong><p>{turn.text}</p></div>
    </div>
  }

  return <section className="clone-panel" aria-label="模拟对话">
    <header className="clone-header">
      <Avatar src={peerAvatar} name={peerName} size={47} lazy={false} />
      <div className="clone-person"><h2>{peerName}</h2><span className="clone-mark"><Fingerprint size={13} />AI 模拟</span></div>
      <div className="clone-actions">
        <input type="file" accept="image/png,image/jpeg,image/webp" aria-label="选择克隆头像图片" ref={chooser} hidden onChange={event => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void changeAvatar(file)
        }} />
        <button type="button" className="relationship-refresh" onClick={() => chooser.current?.click()}><ImagePlus size={15} />更换头像</button>
        {customAvatar && <button type="button" className="relationship-refresh" onClick={restoreAvatar}>恢复头像</button>}
        {turns.length > 0 && <button type="button" className="relationship-refresh clone-clear" disabled={Boolean(pending)} onClick={clear}><RotateCcw size={15} />清空</button>}
      </div>
    </header>
    {avatarError && <p className="relationship-error clone-feedback" role="alert">{avatarError}</p>}
    {loadError && <div className="clone-read-error">
      <p className="relationship-error" role="alert">{loadError}</p>
      <button type="button" className="relationship-refresh" onClick={() => setRevision(value => value + 1)}>重新读取</button>
    </div>}
    {profile && profile.sampleCount > 0 && <details className="clone-style">
      <summary><span>全部历史 · {profile.sampleCount.toLocaleString('zh-CN')} 条文字样本</span><ChevronDown size={15} /></summary>
      {profile.firstTime && profile.lastTime && <p>{sampleDate.format(profile.firstTime * 1000)} — {sampleDate.format(profile.lastTime * 1000)}</p>}
      <p>平均每条 {profile.averageLength} 个字符，{profile.questionCount} 条带问号。{profile.sampleCount < 4 && '样本较少，模拟可能有偏差。'}</p>
    </details>}
    {Boolean(profile?.sampleCount) && <div className="clone-options">
      {profile?.aiConfigured
        ? <label className="clone-consent"><input type="checkbox" disabled={Boolean(pending)} checked={approved} onChange={event => setApproved(event.target.checked)} />
          <span>同意将表达统计、最多 {RELATIONSHIP_MODEL_EXCERPTS} 条脱敏样本和模拟对话交给已配置的模型。</span>
        </label>
        : <Link className="clone-config-link" to="/settings">配置 AI 模型以开始模拟 <ArrowUpRight size={15} /></Link>}
      {approved && <label className="clone-proactive"><input type="checkbox" checked={proactive} onChange={event => setProactive(event.target.checked)} />主动开场与续聊</label>}
    </div>}
    <div className="clone-transcript" ref={transcript} role="log" aria-label="模拟对话记录">
      {!turns.length && !outgoing && !pending && !loadError && <p className="clone-first-message">{!profile ? '正在读取本机全部聊天记录…' : !profile.sampleCount
        ? '本机聊天记录里没有可用于模拟的对方文字。' : ready ? '从一句你想说的话开始。' : '启用模型后开始对话。'}</p>}
      {turns.map((turn, index) => renderTurn(turn, index))}
      {outgoing && renderTurn({ role: 'self', text: outgoing }, 'outgoing')}
      {pending && <div className="clone-turn simulation" role="status">
        <Avatar src={peerAvatar} name={peerName} size={34} lazy={false} />
        <div><strong>AI 模拟</strong><p><Loader2 size={14} className="spin" />正在输入…</p></div>
      </div>}
    </div>
    <form className="clone-composer" onSubmit={event => { event.preventDefault(); void generate('reply', draft.trim()) }}>
      <textarea ref={composer} aria-label="输入模拟消息" value={draft} disabled={!ready || pending === 'reply'} maxLength={CLONE_TEXT_LIMIT}
        placeholder={ready ? '输入消息，Enter 发送' : '启用模型后输入消息'}
        onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (!event.repeat) void generate('reply', draft.trim())
        }} />
      <button type="submit" className="relationship-generate" disabled={!ready || Boolean(pending) || !draft.trim()} aria-label="发送模拟消息"><Send size={17} /></button>
    </form>
    {error && <p className="relationship-error clone-feedback" role="alert">{error}</p>}
    <p className="clone-footer">模拟消息留在当前页面，离开后清除。</p>
  </section>
}
