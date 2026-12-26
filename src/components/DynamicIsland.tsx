import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { ArrowUpRight, ChevronUp, MessageCircle, Repeat2, Sparkles, X } from 'lucide-react'
import { Avatar } from './Avatar'
import { renderTextWithEmoji } from '../utils/renderTextWithEmoji'
import type { NotificationData } from './NotificationToast'
import './DynamicIsland.scss'

type Props = {
  data: NotificationData
  secondary?: NotificationData | null
  onClose: () => void
  onClick: (item: NotificationData) => void
  duration?: number
  preview?: boolean
}

function Identity({ item }: { item: NotificationData }) {
  if (item.channel === 'ai-insight') return <span className="di-insight"><Sparkles size={17} fill="currentColor" /></span>
  if (item.avatarUrl) return <Avatar src={item.avatarUrl} name={item.title} size={30} shape="circle" lazy={false} />
  if (item.sessionId && item.sessionId !== 'example' && item.title) {
    const first = Array.from(item.title.trim())[0]
    if (first) {
      const hue = Array.from(item.title).reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 0)
      return <span className="di-monogram" style={{ background: 'hsl(' + hue + ' 42% 35%)' }}>{first}</span>
    }
  }
  return <span className="di-brand"><img src="./ooo-mark.svg" width="30" height="30" alt="" /></span>
}

/** The native window stays put while one surface expands and contracts.
 * Only the newest pair of distinct activities lives in this notification. */
export default function DynamicIsland({ data, secondary, onClose, onClick, duration = 5800, preview }: Props) {
  const [expanded, setExpanded] = useState(false)
  const [selected, setSelected] = useState<string>()
  const [paused, setPaused] = useState(false)
  const [exiting, setExiting] = useState(false)
  const hover = useRef<number | undefined>(undefined)
  const entered = useRef(false)
  const hold = useRef<number | undefined>(undefined)
  const exit = useRef<number | undefined>(undefined)
  const lastPress = useRef<{ id: string; x: number; y: number; consumed: boolean } | undefined>(undefined)
  const compact = useRef<HTMLButtonElement>(null)
  const open = useRef<HTMLButtonElement>(null)
  const openPress = useRef<string | null>(null)
  const latest = useRef({ data, onClose, onClick })
  latest.current = { data, onClose, onClick }
  const showingOther = secondary && selected === secondary.id
  const item = showingOther ? secondary : data
  const other = showingOther ? data : secondary
  const title = item.title || 'oOo'
  const insight = item.channel === 'ai-insight'
  const label = insight ? '查看见解' : item.sessionId ? '打开会话' : '打开 oOo'
  const clearGestures = () => {
    window.clearTimeout(hover.current)
    window.clearTimeout(hold.current)
  }
  const show = (next: boolean, keyboard = false) => {
    clearGestures()
    setExpanded(next)
    if (keyboard) requestAnimationFrame(() => (next ? open : compact).current?.focus({ preventScroll: true }))
  }
  function flip() {
    if (!other) return
    clearGestures()
    setSelected(other.id)
  }

  function dismiss() {
    if (exit.current !== undefined) return
    clearGestures()
    setExiting(true)
    const id = data.id
    const delay = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 230
    exit.current = window.setTimeout(() => {
      if (id === latest.current.data.id) latest.current.onClose()
    }, delay)
  }

  // Never route a press to an item which arrived after pointerdown.
  function navigate(target: NotificationData) {
    if (exiting || latest.current.data.id !== data.id) return
    clearGestures()
    latest.current.onClick(target)
    latest.current.onClose()
  }

  useEffect(() => {
    setExiting(false)
    setSelected(undefined)
    return () => {
      clearGestures()
      window.clearTimeout(exit.current)
      exit.current = undefined
    }
  }, [data.id])

  useEffect(() => {
    if (duration <= 0 || paused || exiting) return
    const timer = window.setTimeout(dismiss, duration)
    return () => window.clearTimeout(timer)
    // The newest callbacks live in latest, independent of parent rerenders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data.id, duration, paused, exiting, expanded, selected])

  useLayoutEffect(() => {
    if (preview || !data.deliveryId) return
    // Widen the native click region before the spring, shrink it after settling.
    const id = data.deliveryId
    if (expanded) window.electronAPI.notification.islandExpanded(id, true)
    else {
      const timer = window.setTimeout(() => window.electronAPI.notification.islandExpanded(id, false), 470)
      return () => window.clearTimeout(timer)
    }
  }, [data.deliveryId, expanded, preview])

  function start(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 || !e.isPrimary) return
    clearGestures()
    e.currentTarget.setPointerCapture(e.pointerId)
    const press = { id: item.id, x: e.clientX, y: e.clientY, consumed: false }
    lastPress.current = press
    hold.current = window.setTimeout(() => {
      press.consumed = true
      show(true)
    }, 330)
  }
  function move(e: ReactPointerEvent<HTMLButtonElement>) {
    const press = lastPress.current
    if (!press || press.consumed || !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const dx = e.clientX - press.x, dy = e.clientY - press.y
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 23) return
    press.consumed = true
    clearGestures()
    if (press.id !== item.id) return
    if (Math.abs(dx) > Math.abs(dy) && other) flip()
    else if (Math.abs(dy) >= Math.abs(dx)) show(dy > 0)
    else {
      const rect = e.currentTarget.getBoundingClientRect()
      show((press.x - rect.left - rect.width / 2) * dx >= 0)
    }
  }

  return <div className="ooo-island" data-notification-style="island"
    data-expanded={expanded} data-split={Boolean(other)} data-exiting={exiting}
    onMouseMove={event => {
      // A new notification can mount under a stationary cursor. Only an
      // intentional movement should reveal text or suspend expiry.
      if (entered.current || event.buttons || (!event.movementX && !event.movementY)) return
      entered.current = true
      clearGestures()
      setPaused(true)
      if (!expanded) hover.current = window.setTimeout(() => show(true), 360)
    }}
    onMouseLeave={event => {
      if (!entered.current) return
      entered.current = false
      clearGestures()
      if (!event.currentTarget.querySelector(':focus-visible')) {
        setPaused(false)
        hover.current = window.setTimeout(() => show(false), 420)
      }
    }}
    onPointerDownCapture={() => window.clearTimeout(hover.current)}
    onFocusCapture={e => { if (e.target.matches(':focus-visible')) setPaused(true) }}
    onBlurCapture={e => {
      if (!e.currentTarget.contains(e.relatedTarget) && !entered.current) setPaused(false)
    }}
    onKeyDown={e => {
      if (e.key === 'Escape') { e.preventDefault(); expanded ? show(false, true) : dismiss() }
      if (other && ['ArrowLeft', 'ArrowRight'].includes(e.key)) { e.preventDefault(); flip() }
      if (e.key === 'ArrowDown') { e.preventDefault(); show(true, true) }
      if (e.key === 'ArrowUp') { e.preventDefault(); show(false, true) }
    }}>
    <div className="di-shell">
      <button type="button" className="di-face" ref={compact} aria-expanded={expanded}
        aria-label={expanded ? label + '，' + title : '展开通知，' + title}
        onPointerDown={start} onPointerMove={move} onPointerUp={() => window.clearTimeout(hold.current)}
        onPointerCancel={() => { clearGestures(); lastPress.current = undefined }}
        onContextMenu={e => { e.preventDefault(); show(true) }}
        onClick={e => {
          const press = lastPress.current
          lastPress.current = undefined
          if (e.detail > 0 && press && (press.consumed || item.id !== press.id)) return
          if (!expanded) show(true, e.detail === 0)
          else navigate(item)
        }}>
        <span className="di-icon" key={item.id} aria-hidden="true"><Identity item={item} /></span>
        <span className="di-signal" key={'pulse' + item.id} aria-hidden="true">
          {[5, 10, 17, 9, 14, 7, 4].map((h, i) =>
            <i key={i} style={{ height: h, animationDelay: (i * 71 - 270) + 'ms' }} />)}
        </span>
        <span className="di-text" aria-hidden={!expanded} key={'copy' + item.id}>
          <span className="di-line"><b dir="auto">{title}</b>
            <time>{new Date(item.timestamp * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}</time>
          </span>
          <span className="di-message" dir="auto">{renderTextWithEmoji(item.content || '收到一条消息', 16)}</span>
        </span>
      </button>
      <div className="di-controls" inert={!expanded}>
        <button type="button" className="di-close" aria-label="关闭消息通知" onClick={dismiss}><X size={15} strokeWidth={2.4} /></button>
        <button type="button" className="di-less" aria-label="收起通知" onClick={e => show(false, e.detail === 0)}><ChevronUp size={19} /></button>
        {other && <button type="button" className="di-swap" aria-label="切换通知" onClick={flip}><Repeat2 size={17} /></button>}
        <button ref={open} type="button" className="di-open"
          onPointerDown={() => { openPress.current = item.id }}
          onPointerCancel={() => { openPress.current = null }}
          onClick={e => {
            const pressed = openPress.current
            openPress.current = null
            if (e.detail === 0 || pressed === item.id) navigate(item)
          }}>
          {insight ? <Sparkles size={16} /> : <MessageCircle size={16} fill="currentColor" />}{label}<ArrowUpRight size={15} />
        </button>
      </div>
    </div>
    {other && <button type="button" className="di-mini" inert={expanded} aria-label={'切换到' + (other.title || 'oOo')}
      onClick={flip}><span key={other.id} aria-hidden="true"><Identity item={other} /></span></button>}
  </div>
}
