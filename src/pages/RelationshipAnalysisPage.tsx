import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ArrowUpRight, Check, ChevronRight, Copy, Fingerprint, HeartHandshake, Loader2, RefreshCw, Search, Sparkles } from 'lucide-react'
import { Avatar } from '../components/Avatar'
import type { ChatSession } from '../types/models'
import { isEligiblePrivateFriendSession } from '../features/relationship-achievements/loader'
import { useAppStore } from '../stores/appStore'
import { useChatStore } from '../stores/chatStore'
import { displayNameOrFallback } from '../utils/displayName'
import { defaultRelationshipTarget, RELATIONSHIP_MODEL_EXCERPTS, RELATIONSHIP_RANGES, type RelationshipAdvice, type RelationshipAnalysis, type RelationshipRange, type RelationshipReply } from '../../shared/relationshipAnalysis'
import AiClonePanel from './AiClonePanel'
import './RelationshipAnalysisPage.scss'

const dateFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'short', day: 'numeric' })
const quoteDate = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const pageSize = 40

function replyInterval(seconds: number | null) {
  if (seconds === null) return '样本不足'
  if (seconds < 60) return Math.round(seconds) + ' 秒'
  if (seconds < 3600) return Math.round(seconds / 60) + ' 分钟'
  return (seconds / 3600).toFixed(1) + ' 小时'
}

function ReplyCards({ replies }: { replies: RelationshipReply[] }) {
  const [copyStatus, setCopyStatus] = useState<{ index: number; ok: boolean }>()
  const copy = async (text: string, index: number) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyStatus({ index, ok: true })
    } catch {
      setCopyStatus({ index, ok: false })
    }
  }
  return <div className="relationship-replies">
    {replies.map((reply, index) => <div className="relationship-reply" key={reply.label + index}>
      <div>
        <h3>{reply.label}</h3>
        <p>{reply.text}</p>
      </div>
      <button type="button" onClick={() => void copy(reply.text, index)}>
        {copyStatus?.index === index && copyStatus.ok ? <Check size={15} /> : <Copy size={15} />}
        {copyStatus?.index === index && copyStatus.ok ? '已复制' : '复制'}
      </button>
    </div>)}
    {copyStatus && !copyStatus.ok && <p className="relationship-error" role="alert">复制失败，可选中文字后手动复制。</p>}
  </div>
}

function RelationshipReading({ session, name, avatar }: { session: string; name?: string; avatar?: string }) {
  const [analysis, setAnalysis] = useState<RelationshipAnalysis>()
  const [range, setRange] = useState<RelationshipRange>('all')
  const [loading, setLoading] = useState(true)
  const [serial, setSerial] = useState(0)
  const [error, setError] = useState('')
  const [aiConfigured, setAiConfigured] = useState(false)
  const [aiWorking, setAiWorking] = useState(false)
  const [aiError, setAiError] = useState('')
  const [goal, setGoal] = useState('')
  const [advice, setAdvice] = useState<RelationshipAdvice>()
  const [selectedTarget, setSelectedTarget] = useState<number>()
  const targetPicker = useRef<HTMLDetailsElement>(null)
  const request = useRef(0)
  const targetIndex = selectedTarget ?? (analysis ? defaultRelationshipTarget(analysis.latest) : -1)
  const target = analysis?.latest[targetIndex]

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setAnalysis(undefined)
    setAiWorking(false)
    setAdvice(undefined)
    setAiError('')
    setError('')
    setSelectedTarget(undefined)
    void window.electronAPI.relationshipAnalysis.load(session, range).then(result => {
      if (cancelled) return
      if (result.success && result.analysis) {
        setAnalysis(result.analysis)
        setAiConfigured(Boolean(result.aiConfigured))
      } else {
        setError(result.error || '暂时无法读取聊天记录')
      }
    }).catch(() => { if (!cancelled) setError('暂时无法读取聊天记录') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; request.current++ }
  }, [session, range, serial])

  useEffect(() => () => { void window.electronAPI.relationshipAnalysis.release().catch(() => {}) }, [session])

  async function generate() {
    if (!aiConfigured || aiWorking || loading || !target) return
    const id = ++request.current
    setAiWorking(true)
    setAiError('')
    setAdvice(undefined)
    try {
      const result = await window.electronAPI.relationshipAnalysis.advise(session, goal, true, range, targetIndex)
      if (request.current !== id) return
      if (result.success && result.advice) setAdvice(result.advice)
      else setAiError(result.error || '暂时无法生成 AI 建议')
    } catch {
      if (request.current === id) setAiError('暂时无法生成 AI 建议')
    } finally {
      if (request.current === id) setAiWorking(false)
    }
  }

  const total = analysis ? analysis.messages.self + analysis.messages.peer : 0
  const share = analysis && total ? analysis.messages.self / total * 100 : 50
  return <div className="relationship-reading" aria-busy={loading}>
    <header className="relationship-person">
      <Avatar src={avatar} name={name} size={48} />
      <div>
        <h2>{name || '所选会话'}</h2>
        <p>{analysis?.firstTime && analysis.lastTime
          ? dateFormat.format(analysis.firstTime * 1000) + ' — ' + dateFormat.format(analysis.lastTime * 1000)
          : (RELATIONSHIP_RANGES.find(option => option.id === range)?.label || '全部历史')}</p>
      </div>
      <button type="button" className="relationship-refresh" disabled={loading || aiWorking} onClick={() => {
        setSerial(count => count + 1)
      }}><RefreshCw size={16} />刷新</button>
    </header>

    <div className="relationship-ranges" role="group" aria-label="分析时间范围">
      {RELATIONSHIP_RANGES.map(option => <button type="button" key={option.id} aria-pressed={range === option.id} onClick={() => setRange(option.id)}>
        {option.label}
      </button>)}
    </div>
    {loading && <div className="relationship-empty" role="status"><Loader2 size={23} className="spin" /><p>正在读取所选时间范围的聊天记录…</p></div>}
    {error && <p className="relationship-error" role="alert">{error}</p>}
    {analysis && <>
      <section className="relationship-card relationship-overview">
        <h2>交流节奏</h2>
        <p className="relationship-observation">{analysis.observation}</p>
        {total > 0 && <div className="relationship-metrics">
          <div><strong>{analysis.days}</strong><span>互动天数</span></div>
          <div><strong>{total}</strong><span>识别到的消息</span></div>
          <div><strong>{analysis.openers.self + analysis.openers.peer}</strong><span>间隔后重新开聊</span></div>
        </div>}
        {total > 0 && <div className="relationship-balance">
          <div className="relationship-balance-labels"><span>你 {analysis.messages.self} 条</span><span>对方 {analysis.messages.peer} 条</span></div>
          <div className="relationship-balance-bar" aria-hidden="true"><span style={{ width: share + '%' }} /></div>
          <div className="relationship-interval">
            <span>你的回复间隔 <strong>{replyInterval(analysis.replyTimes.self.medianSeconds)}</strong></span>
            <span>对方的回复间隔 <strong>{replyInterval(analysis.replyTimes.peer.medianSeconds)}</strong></span>
          </div>
          <p className="relationship-note">已读取所选范围内的 {analysis.inspected.toLocaleString('zh-CN')} 条记录。回复间隔取同一段对话内的中位数。</p>
        </div>}
      </section>

      <section className="relationship-card" aria-label="回复建议">
        <h2><Sparkles size={16} /> AI 回复建议</h2>
        {target && <div className="relationship-target">
          <div className="relationship-target-caption"><strong>正在回应</strong><span>{target.side === 'self' ? '你' : '对方'} · {quoteDate.format(target.time * 1000)}</span></div>
          <p>{target.text}</p>
          {analysis.latest.length > 1 && <details ref={targetPicker} className="relationship-target-picker">
            <summary>更换消息 <ChevronRight size={15} /></summary>
            <div role="group" aria-label="选择要回应的消息">
              {analysis.latest.map((turn, index) => ({ turn, index })).reverse().map(({ turn, index }) =>
                <button type="button" key={index} aria-pressed={index === targetIndex} disabled={aiWorking} onClick={() => {
                  setSelectedTarget(index)
                  setAdvice(undefined)
                  setAiError('')
                  if (targetPicker.current) targetPicker.current.open = false
                }}><span>{turn.side === 'self' ? '你' : '对方'} · {quoteDate.format(turn.time * 1000)}</span><strong>{turn.text}</strong></button>
              )}
            </div>
          </details>}
        </div>}
        {target ? <div className="relationship-model-form">
          {!aiConfigured ? <Link to="/settings">在设置中配置 AI 模型 <ArrowUpRight size={15} /></Link> : <>
            <label htmlFor="relationship-goal">你想回应的重点 <span>选填</span></label>
            <textarea id="relationship-goal" maxLength={240} value={goal} disabled={aiWorking} onChange={event => {
              setGoal(event.target.value)
              setAdvice(undefined)
              setAiError('')
            }} placeholder="例如，先回应对方的邀约，再确认具体时间。" />
            <div className="relationship-model-actions">
              <button type="button" className="relationship-generate" disabled={aiWorking || loading} aria-describedby="relationship-model-data" onClick={() => void generate()}>
                {aiWorking ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                {aiWorking ? '正在生成…' : '生成 AI 建议'}
              </button>
              <p id="relationship-model-data">生成时会向已配置的模型发送最多 {RELATIONSHIP_MODEL_EXCERPTS} 条脱敏文字和你填写的重点。</p>
            </div>
          </>}
          {aiError && <p className="relationship-error" role="alert">{aiError}</p>}
          {advice && <div className="relationship-ai-result" aria-live="polite">
            <h3>对话观察</h3>
            <p>{advice.reading}</p>
            <ReplyCards replies={advice.replies} />
          </div>}
        </div> : <p className="relationship-note">所选时间内没有可用于生成建议的文字消息。</p>}
      </section>
    </>}
  </div>
}

export default function RelationshipAnalysisPage({ mode = 'analysis' }: { mode?: 'analysis' | 'clone' }) {
  const clone = mode === 'clone'
  const PageIcon = clone ? Fingerprint : HeartHandshake
  const Reading = clone ? AiClonePanel : RelationshipReading
  const [params, setParams] = useSearchParams()
  const session = params.get('session') || ''
  const locked = useAppStore(state => state.isLocked)
  const [sessions, setSessions] = useState<ChatSession[]>(() => useChatStore.getState().sessions)
  const [names, setNames] = useState<Record<string, string>>({})
  const [keyword, setKeyword] = useState('')
  const [shown, setShown] = useState(pageSize)
  const [accountVersion, setAccountVersion] = useState(0)
  const [listState, setListState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const query = useDeferredValue(keyword).trim().toLowerCase()
  const contacts = useMemo(() => sessions.filter(item => isEligiblePrivateFriendSession({
    sessionId: item.username,
    selfAccountId: item.selfAccountId
  })), [sessions])
  const selected = contacts.find(item => item.username === session)
  const label = (item: ChatSession) => displayNameOrFallback(item.username, names[item.username], item.displayName)
  const visible = useMemo(() => query ? contacts.filter(item =>
    displayNameOrFallback(item.username, names[item.username], item.displayName).toLowerCase().includes(query) ||
    item.username.toLowerCase().includes(query)
  ) : contacts, [contacts, names, query])

  useEffect(() => window.electronAPI.config.onChanged(({ key }) => {
    if (!['myAccountId', 'dbPath', 'decryptKey'].includes(key)) return
    setNames({})
    setSessions([])
    setKeyword('')
    setShown(pageSize)
    setAccountVersion(version => version + 1)
  }), [])

  useEffect(() => {
    if (locked) return
    let cancelled = false
    setListState('loading')
    void window.electronAPI.chat.getSessions().then(async result => {
      if (cancelled) return
      if (!result.success || !result.sessions) { setListState('failed'); return }
      setSessions(result.sessions)
      setListState('ready')
      const missing = result.sessions.filter(item => isEligiblePrivateFriendSession({
        sessionId: item.username,
        selfAccountId: item.selfAccountId
      }) && (!item.displayName || item.displayName === item.username)).map(item => item.username)
      if (!missing.length) return
      const response = await window.electronAPI.chat.refreshSessionContactDisplayNames(missing).catch(() => undefined)
      if (cancelled || !response?.success || !response.contacts) return
      setNames(Object.fromEntries(Object.entries(response.contacts).map(([id, contact]) => [id, contact.displayName])))
    }).catch(() => { if (!cancelled) setListState('failed') })
    return () => { cancelled = true }
  }, [accountVersion, locked])

  if (locked) return null
  return <div className="relationship-analysis">
    <div className="relationship-analysis-inner">
      <header className="relationship-page-title">
        <div className="relationship-page-icon"><PageIcon size={26} /></div>
        <div><h1>{clone ? 'AI 克隆' : '情感分析'}</h1><p>{clone ? '参考一位好友的文字表达习惯，开启模拟对话。' : '从你与一位好友的聊天里，看看交流节奏和可以怎么回。'}</p></div>
      </header>
      <div className="relationship-workspace">
        <aside className="relationship-picker" aria-label="选择私聊">
          <div className="relationship-picker-top">
            <h2>选择会话</h2>
            <label><Search size={17} /><input aria-label="搜索好友" value={keyword} onChange={event => {
              setKeyword(event.target.value)
              setShown(pageSize)
            }} placeholder="搜索好友" /></label>
          </div>
          <div className="relationship-contact-list">
            {visible.slice(0, shown).map(item => <button type="button" key={item.username} aria-pressed={item.username === session}
              onClick={() => setParams({ session: item.username }, { replace: true })}>
              <Avatar src={item.avatarUrl} name={label(item)} size={36} />
              <span>{label(item)}</span>
              {item.username === session && <ChevronRight size={16} />}
            </button>)}
            {visible.length > shown && <button type="button" className="relationship-more" onClick={() => setShown(count => count + pageSize)}>显示更多</button>}
            {!visible.length && <p className="relationship-list-note" role="status">{listState === 'loading' ? '正在读取会话…'
              : listState === 'failed' ? '暂时无法读取会话' : keyword ? '没有匹配的好友' : '没有可分析的两人私聊'}</p>}
          </div>
          {listState === 'failed' && <button type="button" className="relationship-more" onClick={() => setAccountVersion(value => value + 1)}>重新读取</button>}
        </aside>
        {session
          ? <Reading key={accountVersion + ':' + session} session={session} name={selected && label(selected)} avatar={selected?.avatarUrl} account={selected?.selfAccountId} />
          : <div className="relationship-empty"><PageIcon size={36} /><h2>选一位好友开始</h2><p>{clone ? '在本机从第一条可读聊天开始提取对方的表达样本。' : '选择时间范围，查看互动节奏和回复建议。'}</p></div>}
      </div>
    </div>
  </div>
}
