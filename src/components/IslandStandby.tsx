import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowLeft, Check, ChevronUp, Download, MessageCircle, Moon, Pause, Play, RotateCcw, Sparkles, Sun, Timer } from 'lucide-react'
import type { IslandRoute, IslandStandby as Standby } from '../../shared/island'
import { freshTimer, islandMinutes, restoreTimer, timerView, toggleTimer } from '../utils/islandTimer'
import type { LyricMemory } from '../utils/islandLyrics'
import { Cover, IslandMusic, MiniMusic, useIslandMusic } from './IslandMusic'
import './DynamicIsland.scss'
import './IslandStandby.scss'

const SESSION_KEY = 'ooo.island.timer.v1'
const phases: Record<string, string> = {
  preparing: '准备导出', exporting: '导出聊天', 'exporting-media': '导出媒体',
  'exporting-voice': '导出语音', writing: '写入文件', complete: '正在收尾'
}
const dateFormat = new Intl.DateTimeFormat('zh-CN', {month:'long', day:'numeric', weekday:'short'})
const timeFormat = new Intl.DateTimeFormat('zh-CN', {hour:'2-digit', minute:'2-digit', hourCycle:'h23'})
const shortcuts = [
  { label: '聊天', route: '/chat', icon: MessageCircle },
  { label: 'AI 助手', route: '/ai', icon: Sparkles },
  { label: '导出', route: '/export', icon: Download }
] as const

function Dial({ fraction, done, pause }: { fraction: number; done: boolean; pause: boolean }) {
  return <span className="si-dial" aria-hidden="true">
    <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.6">
      <circle cx="14" cy="14" r="11.5" opacity=".23" />
      <circle cx="14" cy="14" r="11.5" pathLength="100" strokeDasharray="100" strokeLinecap="round"
        transform="rotate(-90 14 14)" strokeDashoffset={done ? 0 : 100 - fraction * 100} />
    </svg>
    {done ? <Check size={14}/> : pause ? <Pause size={11} fill="currentColor"/> : <Timer size={13}/>}
  </span>
}

type Props = {
  state: Standby
  lyricAnchor?: LyricMemory
  onShortcut: (route: IslandRoute) => void
  preview?: boolean
}

export default function IslandStandby({ state, onShortcut, preview = false, lyricAnchor }: Props) {
  const [timer, setTimer] = useState(() => {
    try { if (!preview) return restoreTimer(sessionStorage.getItem(SESSION_KEY)) } catch { /* session storage is optional */ }
    return freshTimer()
  })
  const [now, setNow] = useState(Date.now)
  const [expanded, setExpanded] = useState(false)
  const [detail, setDetail] = useState(false)
  const [player, setPlayer] = useState(false)
  const picking = useRef(false)
  const entered = useRef(false)
  const face = useRef<HTMLButtonElement>(null)
  const tool = useRef<HTMLButtonElement>(null)
  const play = useRef<HTMLButtonElement>(null)
  const hover = useRef<number | undefined>(undefined)
  const press = useRef<{x:number; y:number; consumed:boolean} | null>(null)
  const info = timerView(timer, now)
  const { progress, song } = state
  const musicVisible = Boolean(song && player && !detail)
  const mini = Boolean(song && !info.active && !progress)
  const music = useIslandMusic(song ?? null, expanded && musicVisible, lyricAnchor)
  const night = new Date(now).getHours() < 6 || new Date(now).getHours() >= 18
  const text = timeFormat.format(now)
  const timerTitle = info.done ? '计时结束' : info.active && !info.running ? '已暂停' : timer.minutes ? '专注计时' : '秒表'
  const progressText = progress && progress.total ? progress.current + ' / ' + progress.total : '处理中'
  const clearHover = () => window.clearTimeout(hover.current)
  const setPicking = useCallback((value: boolean) => {
    picking.current = value
    window.clearTimeout(hover.current)
  }, [])
  const focus = (element: { current: HTMLButtonElement | null }) =>
    requestAnimationFrame(() => element.current?.focus({preventScroll:true}))

  // The timer survives message replacements and document reloads, but no
  // conversation data is stored here. The settings demo is completely separate.
  useLayoutEffect(() => {
    if (!preview) {
      try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(timer)) } catch { /* memory-only */ }
    }
  }, [timer, preview])

  useEffect(() => {
    let update: number
    const tick = () => {
      const stamp = Date.now()
      setNow(stamp)
      const view = timerView(timer, stamp)
      const delay = view.running ? 1000 - view.elapsed % 1000 :
        expanded && !detail ? 1000 - stamp % 1000 : 60000 - stamp % 60000
      update = window.setTimeout(tick, delay + 8)
    }
    const wake = () => { window.clearTimeout(update); tick() }
    tick()
    document.addEventListener('visibilitychange', wake)
    return () => {
      window.clearTimeout(update)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [timer, expanded, detail])
  useEffect(() => clearHover, [])
  useLayoutEffect(() => {
    if (preview) return
    const publish = () => window.electronAPI.notification.islandExpanded(state.id, expanded)
    if (expanded) { publish(); return }
    const wait = window.setTimeout(publish, 480)
    return () => window.clearTimeout(wait)
  }, [state.id, expanded, preview])

  function reveal(keyboard = false) {
    clearHover()
    setNow(Date.now())
    setDetail(info.active)
    setPlayer(mini)
    setExpanded(true)
    if (keyboard) {
      if (mini) requestAnimationFrame(() => face.current?.parentElement?.querySelector<HTMLButtonElement>('.si-lrc')?.focus())
      else focus(info.active ? play : tool)
    }
  }
  function collapse(keyboard = false) {
    clearHover()
    setExpanded(false)
    if (keyboard) focus(face)
  }
  function switchView(next: boolean, keyboard = false) {
    setPlayer(false)
    setDetail(next)
    if (keyboard) focus(next ? play : tool)
  }
  function toggle() {
    const stamp = Date.now()
    setNow(stamp)
    setTimer(v => toggleTimer(v, stamp))
  }
  function swipe(event: PointerEvent<HTMLDivElement>) {
    const initial = press.current
    if (!initial || initial.consumed || !event.buttons) return
    const dx = event.clientX - initial.x, dy = event.clientY - initial.y
    if (Math.max(Math.abs(dx),Math.abs(dy)) < 22) return
    initial.consumed = true
    if (!expanded) reveal()
    else if (dy < -20 && Math.abs(dy) > Math.abs(dx)) collapse()
    else if (Math.abs(dx) >= 22) switchView(musicVisible ? false : !detail)
  }

  return <div className="ooo-island si-standby" data-expanded={expanded} data-view={musicVisible ? 'music' : detail ? 'timer' : 'clock'} data-music={mini}
    data-running={info.running} data-done={info.done} data-period={night ? 'night' : 'day'}
    onMouseMove={event => {
      if (entered.current || event.buttons || (!event.movementX && !event.movementY)) return
      entered.current = true
      clearHover()
      if (!expanded) hover.current = window.setTimeout(() => reveal(), 340)
    }}
    onMouseLeave={e => {
      // Reshaping an Electron window can emit a leave with no pointer travel.
      // Only a deliberate hover should schedule a matching automatic fold.
      if (!entered.current) return
      entered.current = false
      clearHover()
      if (expanded && !picking.current && !e.currentTarget.querySelector(':focus-visible')) {
        hover.current = window.setTimeout(() => collapse(), 520)
      }
    }}
    onPointerDown={e => {
      clearHover()
      if (e.target instanceof HTMLInputElement) {
        press.current = null
        return
      }
      press.current = {x:e.clientX, y:e.clientY, consumed:false}
      if (!expanded && e.isPrimary && e.button === 0) {
        clearHover()
        hover.current = window.setTimeout(() => {
          if (press.current) press.current.consumed = true
          reveal()
        }, 340)
      }
    }}
    onPointerMove={swipe}
    onPointerUp={() => { if (!expanded) clearHover() }}
    onPointerCancel={() => { press.current = null; clearHover() }}
    onClickCapture={e => {
      if (press.current?.consumed && e.detail > 0) { e.preventDefault(); e.stopPropagation() }
      press.current = null
    }}
    onKeyDown={e => {
      if (e.target instanceof HTMLInputElement && e.key !== 'Escape') return
      if (e.key === 'Escape' || e.key === 'ArrowUp') { e.preventDefault(); collapse(true) }
      if (e.key === 'ArrowDown' && !expanded) { e.preventDefault(); reveal(true) }
      if (expanded && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault(); switchView(musicVisible ? false : !detail, true)
      }
    }}>
    <div className="di-shell">
      <button type="button" ref={face} className="si-face" aria-expanded={expanded} inert={expanded}
        aria-label={'展开灵动岛，' + (info.active ? timerTitle + info.text : progress ? '导出' + progressText : song ? song.title : text)}
        onClick={e => reveal(e.detail === 0)}>
        {mini && song ? <MiniMusic song={song} line={music.line}/> : <>
        {info.active ? <Dial fraction={info.fraction} done={info.done} pause={!info.running}/> :
          progress ? <Download className="si-exporting" size={20}/> :
          <span className="si-sky">{night ? <Moon size={18} fill="currentColor"/> : <Sun size={21}/>}</span>}
        <strong>{info.active ? info.done ? '计时结束' : info.text : progress ? progressText : text}</strong></>}
      </button>
      <div className="si-content" inert={!expanded}>
        <button type="button" className="si-fold" aria-label="收起灵动岛" onClick={e => collapse(e.detail === 0)}><ChevronUp size={18}/></button>
        {musicVisible && song
          ? <IslandMusic song={song} music={music} picking={setPicking} back={keyboard=>switchView(false,keyboard)} />
          : !detail ? <div className="si-home">
          <div className="si-clock"><b>{text}</b><span>{String(new Date(now).getSeconds()).padStart(2,'0')}</span></div>
          <div className="si-date">{dateFormat.format(now)}</div>
          {progress ? <button type="button" className="si-job" onClick={() => {collapse();onShortcut('/export')}}>
            <span>{phases[progress.phase] ?? '导出中'}</span><b>{progressText}</b>
          </button> : song ? <button className="si-jump-music" type="button" aria-label="显示音乐与歌词"
            onClick={() => setPlayer(true)}><Cover song={song}/><span>{song.title}</span></button> : null}
          <div className="si-actions">
            {shortcuts.map(({label,route,icon:Icon}) => <button type="button" key={route} data-route={route}
              onClick={() => {collapse();onShortcut(route)}}><Icon size={19}/>{label}</button>)}
            <button ref={tool} type="button" className="si-focus" onClick={e => switchView(true, e.detail === 0)}>
              <Timer size={19}/>{info.active ? info.done ? '已结束' : info.text : '计时'}
            </button>
          </div>
        </div> : <div className="si-timer">
          <button type="button" className="si-back" aria-label="返回快捷入口" onClick={e => switchView(false,e.detail===0)}><ArrowLeft size={17}/></button>
          <div className="si-time"><b>{info.text}</b><span role="status">{timerTitle}</span></div>
          <button type="button" className="si-reset" aria-label="重设计时" onClick={() => setTimer(freshTimer(timer.minutes))}><RotateCcw size={17}/></button>
          <button ref={play} type="button" className="si-play" aria-label={info.running ? '暂停' : info.done ? '再来一次' : info.active ? '继续' : '开始'}
            onClick={toggle}>{info.running ? <Pause fill="currentColor" size={18}/> : <Play fill="currentColor" size={17}/>}</button>
          <div className="si-durations" role="group" aria-label="计时模式">
            {islandMinutes.map(minutes => <button type="button" key={minutes} aria-pressed={timer.minutes===minutes}
              aria-label={minutes ? minutes + ' 分钟' : '秒表'}
              disabled={info.active && !info.done && timer.minutes !== minutes}
              onClick={() => { if (!info.active || info.done) setTimer(freshTimer(minutes)) }}>
              {minutes ? minutes + '′' : '秒表'}
            </button>)}
          </div>
          <div className="si-track"><i style={{transform:'scaleX(' + info.fraction + ')'}} /></div>
        </div>}
      </div>
    </div>
  </div>
}
