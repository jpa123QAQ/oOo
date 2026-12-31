import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ImagePlus, Link2, Loader2, Paperclip, Send, X } from 'lucide-react'
import type { WeChatSenderMode, WeChatSenderReason } from '../types/electron'
import { useShowWeChatComposer } from '../services/useShowWeChatComposer'
import './WeChatComposer.scss'

const encoder = new TextEncoder()
const connectionKeys = new Set(['dbPath', 'decryptKey', 'myAccountId'])
type Connection = { token: string; mode: WeChatSenderMode; canvas?: boolean }

function canvasWarning(text: string) {
  if (text.length > 160) return '微信兼容模式支持最多 160 字，请缩短文字。'
  if (/[\p{C}\p{Zl}\p{Zp}\u{10000}-\u{10ffff}]/u.test(text)) return '微信兼容模式仅支持单行普通文字，请移除换行或特殊字符。'
  return ''
}

type ComposerProps = { session: string; name: string; onSubmitted?: () => void }
type LocalDraft = { text: string; phase: 'editing' | 'submitting' | 'uncertain' }
const blank: LocalDraft = { text:'', phase:'editing' }

// Owned by one chat page and its account, never persisted. Do not transfer
// attachments, confirmation decisions, tokens or pending navigation between chats.
function createDraftBook() {
  const entries = new Map<string,LocalDraft>()
  const listeners = new Set<() => void>()
  const notify = () => listeners.forEach(fn => fn())
  const read = (session:string) => entries.get(session) ?? blank
  const put = (session:string, draft:LocalDraft) => {
    if (!draft.text && draft.phase==='editing') entries.delete(session)
    else entries.set(session,draft)
    notify()
  }
  return {
    read,
    subscribe(fn:()=>void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    clear() { entries.clear(); notify() },
    edit(session:string,text:string) {
      const old=read(session)
      if(old.phase!=='submitting') put(session,{...old,text})
    },
    acknowledge(session:string) {
      const old=read(session)
      if(old.phase==='uncertain') put(session,{...old,phase:'editing'})
    },
    begin(session:string, attachment:boolean) {
      const ticket: LocalDraft = {text:read(session).text,phase:'submitting'}
      put(session,ticket)
      return (result:{success:boolean; uncertain?:boolean})=>{
        // A late result may be for a closed view or an account already cleared.
        if(read(session)!==ticket)return
        put(session,{
          text:result.success && !attachment ? '' : ticket.text,
          phase:result.uncertain ? 'uncertain' : 'editing'
        })
      }
    }
  }
}

function SessionComposer({ session, name, onSubmitted, drafts }: ComposerProps & { drafts: ReturnType<typeof createDraftBook> }) {
  const visible = useShowWeChatComposer()
  const {text,phase} = useSyncExternalStore(drafts.subscribe,()=>drafts.read(session))
  const submitting = phase === 'submitting'
  const uncertain = phase !== 'editing'
  const [connection, setConnection] = useState<Connection>()
  const [recovering, setRecovering] = useState(false)
  const [reason, setReason] = useState<WeChatSenderReason>()
  const [busy, setBusy] = useState<'connect' | 'send' | 'pick'>()
  const [file, setFile] = useState<{id: string; name: string; size: number; kind: 'image' | 'file'}>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState(false)
  const [matchingDraft,setMatchingDraft]=useState(false)
  const [pasteHelp, setPasteHelp] = useState(false)
  useEffect(() => { setPasteHelp(false) }, [file])
  const inFlight = useRef(false)
  const generation = useRef(0)
  const attachmentRef = useRef<HTMLDivElement>(null)
  useEffect(() => { if (file) attachmentRef.current?.focus?.({preventScroll:true}) }, [file])
  useEffect(() => {
    if (!visible || connection?.mode !== 'direct' || uncertain) return
    let disposed = false, checking = false, failures = 0, lost = false
    let timer: ReturnType<typeof window.setTimeout> | undefined
    const clear = () => { if (timer !== undefined) window.clearTimeout(timer); timer = undefined }
    const check = async () => {
      if (disposed || inFlight.current || checking || document.hidden) return
      clear()
      checking = true
      const current = generation.current
      const valid = () => !disposed && generation.current === current
      try {
        // A background recovery must never select a conversation or transmit a draft.
        const result = lost
          ? await window.electronAPI.wechatSender.connect(session, false)
          : await window.electronAPI.wechatSender.status({session, token: connection.token})
        if (!valid()) return
        if (result.success && (!result.mode || result.mode === 'direct') && (!lost || result.token)) {
          if (lost && result.token) setConnection({token:result.token,mode:'direct',canvas:result.canvas})
          if (failures || recovering) {
            setReason(undefined)
            setRecovering(false)
            setError(false)
            if (!matchingDraft) setNotice('微信会话已恢复，未自动发送。')
          }
          failures = 0
          lost = false
          return
        }
        lost ||= Boolean(result.disconnected)
        setReason(result.reason)
        if (!matchingDraft) setNotice(result.error || result.message || '微信会话暂不可用，草稿已保留。')
      } catch {
        if (!valid()) return
        lost = true
        if (!matchingDraft) setNotice('微信连接已中断，正在重新核对。')
      } finally { checking = false }
      setRecovering(true)
      setError(false)
      const delay = [360, 950, 2350, 5500, 10500][failures++]
      if (delay) timer = window.setTimeout(check, delay)
      else { setConnection(undefined); setRecovering(false) }
    }
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    if (recovering) timer = window.setTimeout(check, 850)
    return () => {
      disposed = true
      clear()
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [connection, session, visible, uncertain, matchingDraft])
  // Warm up only a read-only connection while the user types. The submit
  // action still revalidates recipient uniqueness, window and current draft.
  const hasDraft = Boolean(text.trim() || file)
  useEffect(() => {
    if (!visible || busy || connection || uncertain || matchingDraft || !hasDraft) return
    const current = generation.current
    let disposed = false, attempts = 0, probing = false
    let timer: number
    // An obscured window can miss the entire warm-up. Resume only after
    // returning, with at most one outstanding read per draft.
    const wake = () => {
      window.clearTimeout(timer)
      if (!document.hidden && !probing && !disposed) {
        attempts = 0
        timer = window.setTimeout(probe, 175)
      }
    }
    const probe = async () => {
      const valid = () => !disposed && current === generation.current && !inFlight.current
      if (!valid() || document.hidden || probing) return
      probing = true
      try {
        const r = await window.electronAPI.wechatSender.connect(session, false)
        if (!valid()) return
        if (r.success && r.mode === 'direct' && r.token) {
          setConnection({token:r.token,mode:'direct',canvas:r.canvas})
          setRecovering(false); setReason(undefined)
          // A successful passive connection does not mean a failed send succeeded.
          if (!error && !file) setNotice('')
          return
        }
        if (r.reason === 'conversation-mismatch') return
      } catch { /* Only a user action can submit. */ }
      finally { probing = false }
      if (valid() && !document.hidden && attempts < 3) timer = window.setTimeout(probe, [700,2100,5200][attempts++])
    }
    // Alt-Tab from Weixin doesn't always trigger visibilitychange.
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    wake()
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [session, visible, hasDraft, connection, busy, uncertain, matchingDraft, error, file])
  const bytes = useMemo(() => encoder.encode(text).length, [text])
  useEffect(() => () => {
    if (file) void window.electronAPI.wechatSender.clearAttachment(file.id).catch(() => {})
  }, [file])

  const pick = async (kind: 'image' | 'file') => {
    if (inFlight.current || uncertain) return
    const current = ++generation.current
    inFlight.current = true
    setBusy('pick')
    try {
      const item = await window.electronAPI.wechatSender.pick(session, kind)
      if (current !== generation.current) {
        if (item.id) await window.electronAPI.wechatSender.clearAttachment(item.id)
        return
      }
      if (item.id && item.name && item.size) {
        setMatchingDraft(false)
        setFile({id:item.id, name:item.name, size:item.size, kind})
        setError(false)
        setNotice('仅发送附件，文字草稿保留。发送时会短暂使用剪贴板。')
      } else if (item.error) { setError(true); setNotice(item.error) }
    } catch {
      if (current === generation.current) { setError(true); setNotice('选择附件失败，请重试。') }
    } finally {
      if (current === generation.current) { inFlight.current = false; setBusy(undefined) }
    }
  }

  useEffect(() => {
    const unsubscribe = window.electronAPI.config.onChanged(({ key }) => {
      if (!connectionKeys.has(key)) return
      generation.current++
      inFlight.current = false
      drafts.clear()
      setFile(undefined)
      setConnection(undefined)
      setRecovering(false)
      setReason(undefined)
      setBusy(undefined)
      setMatchingDraft(false)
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
  }, [session,drafts])

  const connectOrSend = async (send: boolean, withCtrl = false, confirmDraft = false) => {
    if (send && matchingDraft !== confirmDraft) {
      if (matchingDraft) setNotice('请核实微信里已有的草稿，再点击「发送已有草稿」。')
      return
    }
    if (!visible || inFlight.current || drafts.read(session).phase==='submitting' || (send && (uncertain || (!file && (!text.trim() || bytes > 10000))))) return
    if (send && !file && connection?.canvas && !recovering && canvasWarning(text)) return
    if (send && file && pasteHelp && !withCtrl) {
      setNotice('微信没有接收上次粘贴。请先核对草稿为空，再按住 Ctrl 点击发送，保持至附件预览出现。')
      attachmentRef.current?.focus?.({preventScroll:true})
      return
    }
    const current = ++generation.current
    const isCurrent = () => generation.current === current
    inFlight.current = true
    setMatchingDraft(false)
    setBusy(send ? 'send' : 'connect')
    setError(false)
    let finish: ReturnType<typeof drafts.begin> | undefined
    try {
      // Connections may outlive their native window. Bind again on the user's
      // action, before handing over any text. Never retry a submission.
      setNotice('正在后台核对微信会话…')
      const warmToken = send && !file && !confirmDraft && !recovering && connection?.mode === 'direct' ? connection.token : undefined
      setRecovering(false)
      setConnection(undefined)
      const connected = await window.electronAPI.wechatSender.connect(session, true, warmToken)
      if (!isCurrent()) return
      const active: Connection | undefined = connected.success && connected.token
        ? { token: connected.token, mode: connected.mode ?? 'direct', canvas: connected.canvas } : undefined
      setConnection(active)
      setReason(connected.reason)
      if (active?.mode === 'direct') drafts.acknowledge(session)
      setNotice(connected.message || connected.error || '暂时无法连接微信。')
      setError(!active)
      if (!send || active?.mode !== 'direct') return
      if (!file && active.canvas && canvasWarning(text)) {
        setError(true)
        setNotice(canvasWarning(text))
        return
      }
      setNotice(file && withCtrl ? '请保持按住 Ctrl，等待微信加载附件…' : '正在后台提交给微信…')
      finish = drafts.begin(session,Boolean(file))
      const result = await window.electronAPI.wechatSender.send({ session, token: active.token, requestId: crypto.randomUUID(),
        ...(file ? {attachmentId: file.id} : {text, ...(confirmDraft?{confirmDraft:true}:{})}) })
      finish(result)
      if (!isCurrent()) return
      setReason(result.reason)
      setNotice(result.message || result.error || '未能提交消息。')
      setError(!result.success)
      if (result.success) {
        if (result.mode) setConnection({ ...active, mode: result.mode })
        if (file) setFile(undefined)
        window.dispatchEvent(new Event('wechat-message-submitted'))
        try { onSubmitted?.() } catch (error) { console.error('微信消息已提交，刷新回调失败', error) }
      } else {
        if (!file && result.matchingDraft && !result.uncertain && !result.disconnected) {
          setMatchingDraft(true)
          setError(false)
          return
        }
        if (file && !result.uncertain && !result.disconnected && result.mode === 'direct' &&
            result.reason === 'controls-unavailable' && result.error?.includes('未接受后台粘贴')) {
          setPasteHelp(true)
          setReason(undefined)
          setNotice('微信未接收附件，未点击发送。确认微信草稿为空后，按住 Ctrl 点击发送，保持至附件预览出现。')
          attachmentRef.current?.focus?.({preventScroll:true})
          return
        }
        if (file && result.uncertain) {
          setFile(undefined)
          setNotice('附件提交结果待核对。如需重发，请在微信核对后重新选择附件。')
        }
        if (result.uncertain || result.disconnected) setConnection(undefined)
        else if (result.mode === 'draft' || result.mode === 'window') setConnection({ ...active, mode: result.mode })
        else if (result.recovering) {
          setRecovering(true)
          setConnection({...active})
        } else if (result.reason) setConnection(undefined)
      }
    } catch {
      finish?.({success:false, uncertain:true})
      if (!isCurrent()) return
      setConnection(undefined)
      setRecovering(false)
      setReason(undefined)
      setError(true)
      if (file && finish) setFile(undefined)
      setNotice(finish ? '提交结果待核对，请勿重复发送。' : '暂时无法连接微信，草稿已保留。')
    } finally {
      if (isCurrent()) {
        inFlight.current = false
        setBusy(undefined)
      }
    }
  }

  if (!visible) return null

  const ready = !recovering && connection?.mode === 'direct'
  const mismatch = !ready && !uncertain && reason === 'conversation-mismatch'
  const inputWarning = !file && !uncertain && !busy && ready && connection?.canvas ? canvasWarning(text) : ''
  const status = submitting ? '正在提交' : uncertain ? '发送结果待核对'
    : matchingDraft ? '核对已有草稿'
    : busy === 'send' ? '正在提交'
    : busy === 'connect' ? '正在核对收件人'
    : file && pasteHelp && !busy && ready ? '已连接微信 · 附件待粘贴'
    : ready ? connection?.canvas ? '已连接微信 · 兼容模式' : '已连接微信 · 后台发送'
    : mismatch ? '需要核对收件人'
    : recovering ? '等待微信恢复'
    : reason === 'composer-not-exposed' ? '微信未提供发送控件'
    : connection || reason === 'controls-unavailable'
      ? '微信后台发送暂不可用' : '微信未连接'
  return <section className="wechat-composer" aria-label="微信消息发送">
    <div className="composer-surface">
      <div className="composer-top">
        <span className={`composer-status ${ready ? 'connected' : ''}`}><i />{status}</span>
        <span className="composer-target" title={name}>发给 {name}</span>
        <button type="button" className="composer-connect" disabled={Boolean(busy) || submitting} onClick={() => void connectOrSend(false)}>
          {busy === 'connect' ? <Loader2 size={13} className="spin" /> : <Link2 size={13} />}
          {submitting ? '等待结果' : uncertain ? '核对后重新连接' : mismatch ? '重新核对' : reason === 'composer-not-exposed' ? '重新检测' : connection ? '重新连接' : '连接微信'}
        </button>
      </div>
      {file ? <div className="composer-file" ref={attachmentRef} tabIndex={0} role="group" aria-label={pasteHelp?'已选附件，按住 Ctrl 加回车发送，Esc 移除':'已选附件，回车发送，Esc 移除'}
        onKeyDown={event => {
          if (event.currentTarget !== event.target || busy || event.repeat || event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Escape') { event.preventDefault(); setFile(undefined); setNotice('') }
          if (event.key === 'Enter' && !event.shiftKey && !event.altKey && !event.metaKey) {
            event.preventDefault()
            void connectOrSend(true, event.ctrlKey)
          }
        }}>
        {file.kind === 'image' ? <ImagePlus size={19}/> : <Paperclip size={18}/>}
        <span title={file.name}>{file.name}</span>
        <small>{file.size < 1024 ? file.size + ' B' : file.size >= 1048576 ? (file.size / 1048576).toFixed(2) + ' MB' : (file.size / 1024).toFixed(1) + ' KB'}</small>
        <button type="button" aria-label="移除附件" disabled={Boolean(busy)} onClick={() => {setFile(undefined); if (!uncertain) setNotice('')}}><X size={15}/></button>
      </div> : <textarea aria-label="发送到微信的文字" value={text} readOnly={busy === 'send' || submitting}
        placeholder={mismatch ? '文字将保留在这里，核对收件人后可发送' : '输入文字，Enter 发送'} maxLength={10000} onChange={event => {
          if(matchingDraft){setMatchingDraft(false);setNotice('内容已修改，发送前会重新核对微信草稿。')}
          if (inputWarning && !canvasWarning(event.target.value)) { setNotice(''); setError(false) }
          drafts.edit(session,event.target.value)
        }}
        onKeyDown={event => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
          event.preventDefault()
          if (!event.repeat && text.trim()) void connectOrSend(true)
        }} />}
      <div className="composer-bottom">
        <p role="status" className={inputWarning || (error && !mismatch) ? 'error' : ''}>{!file && bytes > 10000 ? '文字超过 10000 字节，请缩短消息。' : inputWarning || notice || (submitting ? '正在等待微信返回提交结果，请勿重复发送。' : uncertain ? '发送结果待核对，请先在微信确认。' : connection?.canvas ? '单行文字，最多 160 字。发送前会重新核对收件人。' : '连接或发送时会自动查找并核对微信会话。')}</p>
        <div className="composer-actions">
          <button type="button" aria-label="选择图片" title="选择图片" className="composer-secondary" disabled={uncertain || Boolean(busy)} onClick={() => void pick('image')}><ImagePlus size={16}/></button>
          <button type="button" aria-label="选择文件" title="选择文件" className="composer-secondary" disabled={uncertain || Boolean(busy)} onClick={() => void pick('file')}><Paperclip size={16}/></button>
          <button type="button" className="composer-send" disabled={uncertain || Boolean(inputWarning) || Boolean(busy) || (!file && (!text.trim() || bytes > 10000))} onClick={event => void connectOrSend(true, event?.ctrlKey, matchingDraft)}>
            {busy === 'send' ? <Loader2 size={15} className="spin" /> : <Send size={15} />}{matchingDraft ? '发送已有草稿' : file ? pasteHelp ? 'Ctrl + 发送' : file.kind === 'image' ? '发送图片' : '发送文件' : '发送'}
          </button>
        </div>
      </div>
    </div>
  </section>
}

export default memo(function WeChatComposer(props: ComposerProps) {
  const [drafts] = useState(createDraftBook)
  return <SessionComposer key={props.session} drafts={drafts} {...props}/>
})
