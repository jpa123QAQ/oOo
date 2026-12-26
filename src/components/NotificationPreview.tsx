import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Check, RotateCcw } from 'lucide-react'
import { useThemeStore } from '../stores/themeStore'
import {
  normalizeNotificationStyle, notificationMaterials, notificationStyles, type NotificationStyle
} from './LiquidGlass/notificationMaterial'
import DynamicIsland from './DynamicIsland'
import IslandStandby from './IslandStandby'
import { NotificationToast, type NotificationData } from './NotificationToast'
import './NotificationPreview.scss'

const scenes = ['流云', '远山', '霞光', '流光'] as const

function PreviewBackdrop({ scene }: { scene: number }) {
  if (scene === 0) return <>
    <div className="notification-preview-orb one" />
    <div className="notification-preview-orb two" />
  </>
  if (scene === 3) return <svg className="notification-silk" viewBox="0 0 640 224"
    preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="ribbon-sky" x2=".85" y2=".6">
        <stop stopColor="var(--silk-blue)"/><stop offset=".61" stopColor="var(--silk-night)"/>
        <stop offset="1" stopColor="var(--silk-violet)"/>
      </linearGradient>
      <linearGradient id="ribbon-crest" x1="0" y1=".2" x2=".94" y2=".52">
        <stop stopColor="#94feff"/><stop offset=".28" stopColor="#629cff"/>
        <stop offset=".56" stopColor="#b2aaff"/><stop offset=".85" stopColor="#ffb19d"/>
        <stop offset="1" stopColor="#fff4c6"/>
      </linearGradient>
      <linearGradient id="ribbon-light" x2=".04" y2=".8">
        <stop stopColor="#fff5d0" stopOpacity=".9" /><stop offset=".5" stopColor="#f595a9" stopOpacity=".38" />
        <stop offset="1" stopColor="#9c9eff" stopOpacity="0" />
      </linearGradient>
    </defs>
    <path fill="url(#ribbon-sky)" d="M0 0h640v224H0z"/>
    <path d="M-6 198C159 232 306 -27 650 73V240H-6Z" fill="url(#ribbon-light)" opacity=".54"/>
    <g fill="none" stroke="url(#ribbon-crest)">
      {Array.from({length: 44}, (_, i) => {
        const n = i / 43
        return <path key={i} strokeWidth={i === 0 ? 1.6 : .8} opacity={.92 - .8 * Math.sqrt(n)}
          d={`M-10 ${198 - 179*n} C159 ${232 - 116*n} 306 ${-27 + 360*n} 650 ${73 - 68*n}`} />
      })}
    </g>
    <path d="M-4 206C220 216 456 -101 657 112V238H-4Z" fill="url(#ribbon-sky)" opacity=".42"/>
    <path d="M-4 206C220 216 456 -101 657 112" stroke="#fff8ef" fill="none" opacity=".48" />
  </svg>
  if (scene === 2) return <div className="notification-dusk" aria-hidden="true" />
  return <svg className="notification-hills" viewBox="0 0 640 224" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id="noti-sky" x2="0" y2="100%">
        <stop stopColor="var(--sky)" />
        <stop offset=".69" stopColor="var(--mist)" />
        <stop offset="1" stopColor="var(--valley)" />
      </linearGradient>
      <radialGradient id="noti-halo">
        <stop stopColor="#fffcec" stopOpacity=".8"/><stop offset="1" stopColor="#f5d7c9" stopOpacity="0"/>
      </radialGradient>
      <linearGradient id="noti-ridge" x2="0" y2="100%">
        <stop stopColor="var(--ridge)"/><stop offset="1" stopColor="var(--valley)"/>
      </linearGradient>
      <path id="noti-fir" d="M0,0l-3,9 1,-1 -3,7 2,-1 -3,7h12l-3,-7 2,1 -3,-7 1,1Z" />
    </defs>
    <path fill="url(#noti-sky)" d="M0 0h640v224H0z"/>
    <circle cx="452" cy="54" r="113" fill="url(#noti-halo)"/>
    <circle cx="452" cy="54" r="18" fill="#fff8e9"/>
    <path fill="var(--far)" d="M0 123l37 -13 36 1 29 -16 20 2 29 -21 18 7 29 -15 31 19 19 -2 44 32 43 -10 39 -23 22 13 12 -2 17 11 53 -18 34 -15 19 5 48 -23 68 35v144H0Z"/>
    <path fill="url(#noti-ridge)" d="M0 82q50 -15 104 4l98 40 52 -8 40 9 44 25 69 -23 83 2 79 -33 71 -6v132H0Z"/>
    <path fill="var(--near)" d="M0 146l75 -25 43 13 45 4 114 40 63 -6 133 -47 59 -8 69 -44 39 -14v165H0Z"/>
    <g fill="var(--valley)">
      <path d="M0 124Q120 146 201 190T460 190Q580 146 640 110v114H0Z"/>
      {Array.from({length: 108}, (_, i) => {
        const x = i * 6, s = .22 + (i * 37 % 17) / 28
        const y = (x < 320 ? 124 + .20 * x + .0007 * x*x : 110 + .51 * (640-x) - .00043 * (640-x)**2)
        return <use key={i} href="#noti-fir" transform={`translate(${x} ${y-18*s}) scale(${s})`} />
      })}
    </g>
    <path fill="none" stroke="var(--valley)" strokeWidth="1.2" strokeLinecap="round" d="M179 37q6 -1 9 3 4 -6 11 -6M160 46q4 0 6 2 3 -4 7 -4"/>
  </svg>
}

export default function NotificationPreview() {
  const glass = useThemeStore(state => state.glassEffectEnabled)
  const selected = useThemeStore(state => normalizeNotificationStyle(state.notificationStyle))
  const demo = useMemo<NotificationData>(() => ({
    id: 'glass-demo', sessionId: '', title: '一条新的消息',
    content: '今天的故事，也值得好好收藏。', timestamp: Math.floor(Date.now() / 1000)
  }), [])
  const island = selected === 'island'
  const [split, setSplit] = useState(false)
  const [idleDemo, setIdleDemo] = useState(false)
  const [pinned, setPinned] = useState(true)
  const [music, setMusic] = useState(true)
  const [saving, setSaving] = useState(false)
  const [shortcut, setShortcut] = useState('')
  useEffect(() => {
    if (!island) return
    let gone = false, version = 0
    const load = async () => {
      const id = ++version
      try {
        const [value, enabled] = await Promise.all([
          window.electronAPI.config.get('notificationIslandPinned'),
          window.electronAPI.config.get('notificationIslandMusic')
        ])
        if (!gone && id === version) {
          setPinned(value !== false)
          setMusic(enabled !== false)
        }
      } catch { if (!gone) setError(true) }
    }
    const clear = window.electronAPI.config.onChanged(({key}) => {
      if (key === 'notificationIslandPinned' || key === 'notificationIslandMusic') void load()
    })
    void load()
    return () => { gone = true; clear() }
  }, [island])

  const pinIsland = async (player = false) => {
    if (saving) return
    setSaving(true)
    setError(false)
    try {
      if (player) {
        await window.electronAPI.config.set('notificationIslandMusic', !music)
        setMusic(!music)
      } else {
        await window.electronAPI.config.set('notificationIslandPinned', !pinned)
        setPinned(!pinned)
      }
    } catch { setError(true) }
    finally { setSaving(false) }
  }
  const example = useMemo(() => ({ ...demo, sessionId: 'example', title: '晚风', content: '天台见，今晚的星星很亮。' }), [demo])
  const insight = useMemo(() => ({ ...demo, sessionId: 'sample-insight', id: 'insight-demo', channel: 'ai-insight',
    title: '今日见解', content: '你们聊得最多的话题，是一起去过的地方。' }), [demo])
  const [floating, setFloating] = useState<NotificationData | null>(null)
  const [opened, setOpened] = useState(false)
  const [sampleVisible, setSampleVisible] = useState(true)
  const [scene, setScene] = useState(0)
  const [error, setError] = useState(false)
  const request = useRef(0)
  const options = useRef<(HTMLButtonElement | null)[]>([])

  const select = async (next: NotificationStyle) => {
    setSampleVisible(true)
    setOpened(false)
    setFloating(null)
    setSplit(false)
    setIdleDemo(false)
    setShortcut('')
    if (selected === next && !error) return
    const id = ++request.current
    setError(false)
    useThemeStore.setState({ notificationStyle: next })
    try {
      await window.electronAPI.config.set('notificationStyle', next)
    } catch {
      const saved = await window.electronAPI.config.get('notificationStyle').catch(() => selected)
      if (request.current !== id) return
      useThemeStore.setState({ notificationStyle: normalizeNotificationStyle(saved) })
      setError(true)
    }
  }
  const move = (e: KeyboardEvent, index: number) => {
    const n = notificationStyles.length
    const first = options.current[0]?.offsetTop
    const columns = options.current.findIndex(button => button && button.offsetTop !== first)
    const step = columns > 0 ? columns : 1
    const positions: Record<string, number> = {
      ArrowRight: index + 1, ArrowLeft: index - 1, ArrowDown: index + step,
      ArrowUp: index - step, Home: 0, End: n - 1
    }
    if (!(e.key in positions)) return
    e.preventDefault()
    const target = (positions[e.key] + n) % n
    options.current[target]?.focus()
    void select(notificationStyles[target])
  }
  const preview = () => {
    setOpened(false)
    setFloating({ ...(island ? example : demo), id: `preview-${Date.now()}`, timestamp: Math.floor(Date.now() / 1000) })
  }

  return <section className="notification-design" aria-label="通知弹窗风格">
    <div className="notification-design-heading">
      <div>
        <h3>弹窗风格</h3>
        <p aria-live="polite">{!glass && selected !== 'ink' && !island
          ? '全局毛玻璃已关闭。可在「外观」开启透光效果。'
          : notificationMaterials[selected].description}</p>
      </div>
      <div className="notification-preview-actions">
        <button type="button" className="btn" onClick={preview} title="只播放示例消息">
          <Bell size={14} aria-hidden="true" />试放通知
        </button>
      </div>
    </div>
    <div className="notification-preview-scene" data-scene={scene} data-island={island}>
      <PreviewBackdrop scene={scene} />
      {sampleVisible ? (
        <div className="notification-demo-static">
          {island
            ? idleDemo
              ? <IslandStandby preview state={{id:'sample', progress:null}}
                  onShortcut={route => setShortcut('示例入口 · ' + ({'/chat':'聊天','/ai':'AI 助手','/export':'导出中心'}[route]))} />
              : <DynamicIsland preview data={example} secondary={split ? insight : null} duration={0}
                onClose={() => setSampleVisible(false)} onClick={() => setOpened(true)} />
            : <NotificationToast preview scenePreview data={demo} duration={0} initialVisible
                onClose={() => setSampleVisible(false)} onClick={() => setOpened(true)} />}
        </div>
      ) : (
        <button className="notification-restore" type="button" onClick={() => setSampleVisible(true)}>
          <RotateCcw size={14} />重新显示示例
        </button>
      )}
      <div className="notification-backgrounds" role="group" aria-label="预览背景">
        {scenes.map((name, i) => <button key={name} type="button" title={name} aria-label={name}
          aria-pressed={i === scene} onClick={() => setScene(i)} />)}
      </div>
    </div>
    {island && <>
      <div className="si-setting">
        <div><b>常驻灵动岛</b><span>oOo 运行时显示时钟、计时器和导出进度。关闭后仅显示通知。</span></div>
        <button className="si-pin" type="button" role="switch" aria-label="常驻灵动岛" disabled={saving}
          aria-checked={pinned} onClick={() => void pinIsland()}><i /></button>
      </div>
      {pinned && <div className="si-setting">
        <div><b>音乐与歌词</b><span>读取 Windows 媒体信息。网易云音乐未提供进度时，使用窗口标题。展开歌曲可导入本地 LRC。</span></div>
        <button type="button" className="si-pin si-music-setting" role="switch" aria-label="音乐与歌词" disabled={saving}
          aria-checked={music} onClick={() => void pinIsland(true)}><i /></button>
      </div>}
      <div className="island-try">
        <span role="status">{idleDemo ? shortcut || '仅在此处体验计时与快捷入口' : '紧凑时隐藏正文'}</span>
        <div>
          <button type="button" aria-pressed={split && !idleDemo} onClick={() => {
            setSplit(idleDemo || !split); setIdleDemo(false); setSampleVisible(true); setOpened(false)
          }}>{split && !idleDemo ? '单条通知' : '体验双岛'}</button>
          <button className="si-preview-mode" type="button" aria-pressed={idleDemo} onClick={() => {
            setIdleDemo(!idleDemo); setShortcut(''); setSampleVisible(true); setOpened(false)
          }}>{idleDemo ? '预览通知' : '预览常驻'}</button>
        </div>
      </div>
    </>}
    <div className="notification-materials" role="radiogroup" aria-label="消息弹窗材质">
      {notificationStyles.map((key, i) => {
        const active = key === selected
        const { name, description } = notificationMaterials[key]
        return <button type="button" key={key} ref={el => { options.current[i] = el }}
          role="radio" aria-checked={active} tabIndex={active ? 0 : -1}
          onClick={() => void select(key)} onKeyDown={e => move(e, i)}
          data-skin={key} className="material-option" title={description}>
          <span className="material-specimen" aria-hidden="true">
            <i />{active && <span className="material-mark"><Check size={11} strokeWidth={3.2} /></span>}
          </span>
          <span>{name}</span>
        </button>
      })}
    </div>
    {error && <p className="notification-preview-error" role="alert">风格未能保存，请重新选择。</p>}
    {opened && <p className="notification-preview-opened" role="status">已打开示例通知</p>}
    {floating && createPortal(<div className={island ? 'notification-island-demo' : 'notification-demo-floating'} aria-label="示例消息弹窗">
      {island
        ? <DynamicIsland key={floating.id} preview data={floating} secondary={split ? insight : null}
            onClose={() => setFloating(null)} onClick={() => setOpened(true)} />
        : <NotificationToast preview data={floating} duration={6000} onClose={() => setFloating(null)} onClick={() => setOpened(true)} />}
    </div>, document.body)}
  </section>
}
