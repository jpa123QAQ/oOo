import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ChevronDown, Fingerprint, ImagePlus, Loader2, RotateCcw, Send } from 'lucide-react'
import { Avatar } from '../components/Avatar'
import { CLONE_FOLLOW_UP_MS, CLONE_TEXT_LIMIT, CLONE_TURN_LIMIT, type CloneProfile, type CloneProgress, type CloneTrigger, type CloneTurn } from '../../shared/aiClone'
import './AiClonePanel.scss'

const sampleDate = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' })
const modelSettings = new Set(['aiModelApiBaseUrl', 'aiModelApiKey', 'aiModelApiModel', 'aiModelApiMaxTokens', 'aiModelProfilesJson', 'activeAiModelProfileId'])
const countMessages = (value: number) => value.toLocaleString('zh-CN')

function cloneActivity(progress: CloneProgress | undefined) {
  if (!progress || progress.phase === 'reading') {
    if (progress?.messages) return '已整理 ' + countMessages(progress.messages) + ' 条，正在准备下一批'
    return progress?.through ? '已读取 ' + countMessages(progress.through) + ' 条，正在准备样本' : '正在读取聊天记录…'
  }
  if (progress.phase === 'retry') return '模型响应较慢，正在重试回复…'
  if (progress.phase === 'reply') return '正在生成回复…'
  const through = countMessages(progress.through ?? progress.messages)
  return progress.retrying ? '模型响应较慢，正在用较小的批次重试…' : '正在整理到第 ' + through + ' 条，等待模型响应…'
}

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
  const [failedTrigger, setFailedTrigger] = useState<CloneTrigger>()
  const [revision, setRevision] = useState({ id: 0, refresh: false })
  const [approved, setApproved] = useState(false)
  const [proactive, setProactive] = useState(true)
  const [turns, setTurns] = useState<CloneTurn[]>([])
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState<CloneTrigger>()
  const [outgoing, setOutgoing] = useState('')
  const [progress, setProgress] = useState<CloneProgress>()
  const [saveNotice, setSaveNotice] = useState('')
  const [clearing, setClearing] = useState(false)
  const busy = useRef(false)
  const cancelledRequest = useRef(0)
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
    busy.current = false
    setProfile(undefined)
    setTurns([])
    setSelfAvatar(undefined)
    setLoadError('')
    setError('')
    setFailedTrigger(undefined)
    setApproved(false)
    setPending(undefined)
    setOutgoing('')
    setProgress(undefined)
    setSaveNotice('')
    setClearing(false)
    void window.electronAPI.aiClone.profile(session, revision.refresh).then(result => {
      if (cancelled) return
      if (result.success && result.profile) {
        const restored = result.turns ?? []
        setProfile(result.profile)
        setSaveNotice(result.profile.storageWarning || '')
        setTurns(restored)
        autoRound.current = restored.length ? restored.filter(turn => turn.role === 'self').length : -1
      }
      else setLoadError(result.error || '暂时无法读取聊天记录')
    }).catch(() => { if (!cancelled) setLoadError('暂时无法读取聊天记录') })
    void window.electronAPI.chat.getMyAvatarUrl().then(result => {
      if (!cancelled && result.success) setSelfAvatar(result.avatarUrl)
    }).catch(() => {})
    return () => { cancelled = true; currentRequest.current++ }
  }, [session, revision])

  useEffect(() => () => { void window.electronAPI.aiClone.release().catch(() => {}) }, [session])

  useEffect(() => window.electronAPI.config.onChanged(({ key }) => {
    if (modelSettings.has(key)) {
      setApproved(false)
      setRevision(value => ({ id: value.id + 1, refresh: false }))
    }
  }), [])

  const approval = profile?.approval
  useEffect(() => window.electronAPI.aiClone.onProgress(next => {
    if (next.approval === approval && busy.current && cancelledRequest.current !== currentRequest.current) {
      setProgress(next)
    }
  }), [approval])

  useEffect(() => {
    setCustomAvatar(savedAvatar(avatarKey))
    return () => { avatarRequest.current++ }
  }, [avatarKey])

  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight
  }, [turns, pending])

  const ready = Boolean(profile?.aiConfigured && profile.messageCount && approved && !clearing)
  const generate = useCallback(async (trigger: CloneTrigger, text = '') => {
    if (!ready || !approval || busy.current || (trigger === 'reply' && (!text || text.length > CLONE_TEXT_LIMIT))) return
    const request = ++currentRequest.current
    const input: CloneTurn[] = trigger === 'reply' ? [{ role: 'self', text }] : []
    busy.current = true
    setPending(trigger)
    setOutgoing(text)
    setError('')
    setFailedTrigger(undefined)
    setProgress(undefined)
    try {
      const history = [...turns.slice(-(CLONE_TURN_LIMIT - input.length)), ...input]
      const result = await window.electronAPI.aiClone.reply(session, history, approval, trigger)
      if (request !== currentRequest.current || request === cancelledRequest.current) return
      const reply = result.reply
      if (result.success && reply) {
        const messageCount = result.messageCount
        if (messageCount) setProfile(previous => previous?.approval === approval ? {
          ...previous, messageCount, prepared: result.prepared === true
        } : previous)
        setSaveNotice(!result.saved ? '本次模拟消息暂时未能保存到本机。' :
          result.prepared ? '' : '对话已保存，风格笔记未保存，下次可能需要重新整理。')
        setTurns(previous => [...previous, ...input, { role: 'simulation', text: reply }])
        if (trigger === 'reply') setDraft('')
      } else {
        setError(result.error || '模拟回复暂时不可用')
        setFailedTrigger(trigger)
      }
    } catch {
      if (request === currentRequest.current && request !== cancelledRequest.current) {
        setError('连接模拟服务失败，可以重试。')
        setFailedTrigger(trigger)
      }
    } finally {
      if (request === currentRequest.current) {
        busy.current = false
        setPending(undefined)
        setOutgoing('')
        setProgress(undefined)
      }
    }
  }, [approval, ready, session, turns])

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

  const stop = () => {
    if (!approval) return
    cancelledRequest.current = currentRequest.current
    void window.electronAPI.aiClone.cancel(approval).catch(() => {})
  }

  const clear = async () => {
    if (!approval || busy.current || clearing) return
    const request = ++currentRequest.current
    setClearing(true)
    try {
      const result = await window.electronAPI.aiClone.clear(approval)
      if (request !== currentRequest.current) return
      if (!result.success) {
        setSaveNotice(result.error || '本机记录未能清空，请重试。')
        return
      }
      setTurns([])
      setDraft('')
      setError('')
      setFailedTrigger(undefined)
      setSaveNotice('')
      setApproved(false)
      autoRound.current = -1
    } catch {
      if (request === currentRequest.current) setSaveNotice('本机记录未能清空，请重试。')
    } finally {
      if (request === currentRequest.current) setClearing(false)
    }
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
        {turns.length > 0 && <button type="button" className="relationship-refresh clone-clear" disabled={Boolean(pending) || clearing} onClick={() => void clear()}><RotateCcw size={15} />清空对话</button>}
      </div>
    </header>
    {avatarError && <p className="relationship-error clone-feedback" role="alert">{avatarError}</p>}
    {loadError && <div className="clone-read-error">
      <p className="relationship-error" role="alert">{loadError}</p>
      <button type="button" className="relationship-refresh" onClick={() => setRevision(value => ({ id: value.id + 1, refresh: false }))}>重新读取</button>
    </div>}
    {profile && profile.messageCount > 0 && <details className="clone-style">
      <summary><span>全部消息 · {countMessages(profile.messageCount)} 条</span>{profile.prepared && <span className="clone-saved">已保存整理结果</span>}<ChevronDown size={15} /></summary>
      {profile.firstTime && profile.lastTime && <p>{sampleDate.format(profile.firstTime * 1000)} — {sampleDate.format(profile.lastTime * 1000)}</p>}
      <p>其中对方文字 {profile.sampleCount.toLocaleString('zh-CN')} 条。{profile.sampleCount < 4 && '可用于模仿措辞的文字较少。'}</p>
      <button type="button" className="relationship-refresh" disabled={Boolean(pending) || clearing} onClick={() => setRevision(value => ({ id: value.id + 1, refresh: true }))}>更新记录</button>
    </details>}
    {Boolean(profile?.messageCount) && <div className="clone-options">
      {profile?.aiConfigured
        ? <label className="clone-consent"><input className="clone-option-input" type="checkbox" checked={approved} disabled={clearing} onChange={event => {
          setApproved(event.target.checked)
          if (!event.target.checked) stop()
        }} />
          <span>{profile.prepared
            ? '同意将已保存的风格笔记和模拟对话交给已配置的模型。'
            : '同意将此私聊的全部消息和模拟对话发送给已配置的模型。历史会分批处理，媒体使用文字描述。'}</span>
        </label>
        : <Link className="clone-config-link" to="/settings">配置 AI 模型以开始模拟 <ArrowUpRight size={15} /></Link>}
      {approved && <label className="clone-proactive"><input className="clone-option-input" type="checkbox" checked={proactive} disabled={clearing} onChange={event => setProactive(event.target.checked)} />主动开场与续聊</label>}
    </div>}
    <div className="clone-transcript" ref={transcript} role="log" aria-label="模拟对话记录">
      {!turns.length && !outgoing && !pending && !loadError && <p className="clone-first-message">{!profile ? '正在读取本机全部聊天记录…' : !profile.messageCount
        ? '本机没有这段私聊的消息。' : ready ? '从一句你想说的话开始。' : '授权模型使用聊天记录后开始对话。'}</p>}
      {turns.map((turn, index) => renderTurn(turn, index))}
      {outgoing && renderTurn({ role: 'self', text: outgoing }, 'outgoing')}
      {pending && <div className="clone-turn simulation clone-activity" role="status" aria-live="polite">
        <Avatar src={peerAvatar} name={peerName} size={34} lazy={false} />
        <div>
          <strong>AI 模拟</strong>
          <div className="clone-activity-body">
            <span><Loader2 size={14} className="spin" />{cloneActivity(progress)}</span>
            {progress && profile && (progress.phase === 'history' || progress.phase === 'reading') &&
              <progress className="clone-meter" aria-label="聊天记录整理进度"
                max={Math.max(profile.messageCount, progress.through ?? 0, progress.messages)} value={progress.messages || undefined} />}
          </div>
        </div>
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
      {pending
        ? <button type="button" className="relationship-refresh clone-stop" onClick={() => stop()}>停止</button>
        : <button type="submit" className="relationship-generate" disabled={!ready || !draft.trim()} aria-label="发送模拟消息"><Send size={17} /></button>}
    </form>
    {error && <div className="clone-read-error">
      <p className="relationship-error" role="alert">{error}</p>
      {failedTrigger && ready && <button type="button" className="relationship-refresh" disabled={Boolean(pending) || (failedTrigger === 'reply' && !draft.trim())}
        onClick={() => void generate(failedTrigger, failedTrigger === 'reply' ? draft.trim() : '')}>重试</button>}
    </div>}
    <p className="clone-footer" role={saveNotice ? 'status' : undefined}>{saveNotice || '模拟对话和已整理的风格笔记加密保存在本机。'}</p>
  </section>
}
