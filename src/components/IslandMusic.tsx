import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowLeft, ChevronLeft, ChevronRight, FilePlus2, Music2, Pause, X } from 'lucide-react'
import type { IslandSong } from '../../shared/island'
import {
  adjacentLyric, localLyrics, lyricClock, lyricIndex, lyricLimit, readLrc, songTime, trackKey,
  type LyricAnchor, type LyricMemory, type LyricSheet,
} from '../utils/islandLyrics'
import './IslandMusic.scss'

export function useIslandMusic(song: IslandSong | null, expanded: boolean, memory?: LyricMemory) {
  const id = song ? trackKey(song) : ''
  const [stored, setStored] = useState<{ key: string; sheet: LyricSheet } | null>(null)
  const [error, setError] = useState('')
  const [tick, setTick] = useState(Date.now)
  const [anchor, setAnchor] = useState<LyricAnchor | null>(() => memory?.current ?? null)
  const current = useRef(id)
  const revision = useRef(0)
  const sheet = stored?.key === id ? stored.sheet : null
  const synced = Boolean(song && !song.titleOnly && (song.duration || song.position))

  useLayoutEffect(() => {
    current.current = id
    setError('')
    return () => { current.current = ''; revision.current++ }
  }, [id])

  useLayoutEffect(() => {
    if (memory && (synced || memory.current?.key !== id)) memory.current = null
    setAnchor(prev => !synced && prev?.key === id ? prev : null)
    setTick(Date.now())
  }, [id, synced, memory])

  useEffect(() => {
    const serial = ++revision.current
    setStored(null)
    if (id) void localLyrics(id).then(value => {
      if (value && revision.current === serial) setStored({ key: id, sheet: value })
    }).catch(() => { /* Import can still be used in memory. */ })
  }, [id])

  useEffect(() => {
    if (!error) return
    const dismiss = window.setTimeout(() => setError(''), 4500)
    return () => window.clearTimeout(dismiss)
  }, [error])

  const limit = synced ? song?.duration ?? 0 : sheet ? lyricLimit(sheet) : 0
  const manual = lyricClock(anchor, id, tick, limit)
  const running = synced ? Boolean(song?.playing) : manual.running
  const position = synced && song ? songTime(song, Math.max(tick, song.updated)) : manual.position
  const index = sheet ? lyricIndex(sheet.lines, position + sheet.shift) : -1
  const line = sheet?.lines[index]?.text || ''

  // Only wake up at a cue boundary in the compact view. In the open panel
  // also keep the small progress indicator moving, without a per-frame loop.
  const next = sheet?.lines[index + 1]
  const deadline = next && sheet ? next.ms - sheet.shift : limit
  const rate = synced ? song?.rate || 1 : 1
  useEffect(() => {
    if (!running || (!expanded && !sheet)) return
    const remaining = deadline > position ? Math.ceil((deadline - position) / rate) : 30000
    const delay = Math.min(expanded ? 250 : 30000, remaining)
    // If the compact card was idle while collapsed, catch up immediately.
    const elapsed = Math.max(0, Date.now() - tick)
    const timer = window.setTimeout(() => setTick(Date.now()), Math.max(12, delay - elapsed))
    return () => window.clearTimeout(timer)
  }, [tick, running, expanded, sheet, deadline, position, rate])

  const moveTo = (at: number, play: boolean) => {
    if (synced || !sheet || !id || current.current !== id) return
    const stamp = Date.now()
    const value = { key: id, at: Math.max(0, Math.min(at, limit)), from: play ? stamp : null }
    if (memory) memory.current = value
    setAnchor(value)
    setTick(stamp)
  }
  const save = async (value: LyricSheet | null, reset = false) => {
    if (current.current !== id || !id) return
    const serial = ++revision.current
    if (reset || !value) {
      if (memory) memory.current = null
      setAnchor(null)
    }
    setTick(Date.now())
    setError('')
    setStored(value ? { key: id, sheet: value } : null)
    try { await localLyrics(id, value) }
    catch { if (serial === revision.current) setError(value ? '本次可用，未能保存歌词' : '未能移除本地歌词') }
  }
  const load = async (file: File, requestedId: string) => {
    if (current.current !== id || !id) return
    if (requestedId !== id) { setError('歌曲已切换，请重新选择歌词'); return }
    const serial = ++revision.current
    try {
      const value = await readLrc(file)
      if (serial === revision.current) await save(value, true)
    } catch (e) {
      if (serial === revision.current) setError(e instanceof Error ? e.message : '无法读取歌词')
    }
  }
  const jump = (step: -1 | 1) => {
    if (!sheet) return
    const target = adjacentLyric(sheet, index, step)
    if (target !== null) moveTo(target, running)
  }
  const follow = () => {
    const live = lyricClock(anchor, id, Date.now(), limit)
    moveTo(live.position >= limit ? 0 : live.position, !live.running)
  }
  return { id, sheet, position, limit, line, synced, load, save, error, follow, jump, running, moveTo }
}

export function Cover({ song }: { song: IslandSong }) {
  return <span className="si-cover">{song.cover
    ? <img alt="" src={song.cover} draggable={false}/>
    : <Music2 size={18} strokeWidth={2.2}/>}</span>
}

const duration = (ms: number) => Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2,'0')

export function IslandMusic({song, music, back, picking}: {
  song: IslandSong; music: ReturnType<typeof useIslandMusic>; back: (keyboard: boolean) => void; picking: (value: boolean) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const requested = useRef<string | null>(null)
  const { id, sheet, position, limit, line, synced, load, save, error, running, jump, follow, moveTo } = music
  useEffect(() => {
    const node = input.current
    const cancel = () => { requested.current = null; picking(false) }
    node?.addEventListener('cancel', cancel)
    return () => { node?.removeEventListener('cancel', cancel); cancel() }
  }, [picking])
  const hasBar = limit > 0 && (synced || !!sheet)
  const hint = synced ? song.playing ? '正在播放' : '已暂停' : '可导入本地歌词，手动跟词'
  return <div className="si-music" data-player={song.player} data-timeline={hasBar}>
    <button type="button" className="si-back" aria-label="返回快捷入口" onClick={e=>back(e.detail===0)}><ArrowLeft size={16}/></button>
    <div className="si-track-info">
      <Cover song={song}/>
      <div><b title={song.title}>{song.title}</b><span>{[song.artist,song.player].filter(Boolean).join(' · ')}</span></div>
    </div>
    <div className="si-lyric" dir="auto" title={error || line}>{error || line || (sheet ? '等待下一句' : hint)}</div>
    {hasBar && <div className="si-timeline" style={{'--played': Math.min(100, position / limit * 100) + '%'} as CSSProperties}>
      <span>{duration(position)}</span>
      {synced
        ? <div className="si-progress" role="progressbar" aria-label="播放进度" aria-valuemax={limit} aria-valuenow={position} aria-valuetext={duration(position)} />
        : <input type="range" min={0} max={limit} step={1} value={Math.round(position)}
            aria-label="调整本地歌词时间" aria-valuetext={duration(position)} title="拖动对齐歌词，不改变播放器进度"
            onPointerDown={e=>{e.stopPropagation();picking(true)}}
            onPointerUp={()=>picking(false)} onPointerCancel={()=>picking(false)} onLostPointerCapture={()=>picking(false)}
            onKeyDown={e=>{
              if (['ArrowLeft','ArrowDown','ArrowRight','ArrowUp'].includes(e.key)) {
                e.preventDefault()
                moveTo(position + (e.key==='ArrowLeft'||e.key==='ArrowDown' ? -1000 : 1000), running)
              }
            }}
            onChange={e=>moveTo(e.currentTarget.valueAsNumber,running)} />}
      <span>{synced ? duration(limit) : '手动'}</span>
    </div>}
    <div className="si-music-footer">
      <input hidden ref={input} type="file" aria-label="导入本地歌词" accept=".lrc" onChange={e=>{
        picking(false)
        const file=e.currentTarget.files?.[0]
        const owner=requested.current ?? id
        requested.current = null
        e.currentTarget.value=''
        if (file) void load(file,owner)
      }}/>
      <button className="si-lrc" type="button" aria-label="选择本地 LRC 歌词" title="为这首歌关联本地 LRC，仅保存在此设备"
        onClick={()=>{requested.current=id;picking(true);input.current?.click()}}><FilePlus2 size={14}/>{sheet ? '更换' : '导入 LRC'}</button>
      {sheet ? <>
        <button type="button" aria-label={synced?'歌词提前半秒':'上一句'} onClick={()=>synced?void save({...sheet,shift:sheet.shift+500}):jump(-1)}><ChevronLeft size={15}/></button>
        {synced ? <button type="button" className="si-offset" onClick={()=>void save({...sheet,shift:0})}
          title="重置歌词偏移">{(sheet.shift/1000).toFixed(1)} s</button> :
          <button type="button" className="si-offset" title="仅调整本地歌词计时" onClick={follow}>{running?'暂停':position>=limit?'重来':'跟词'}</button>}
        <button type="button" aria-label={synced?'歌词延后半秒':'下一句'} onClick={()=>synced?void save({...sheet,shift:sheet.shift-500}):jump(1)}><ChevronRight size={15}/></button>
        <button type="button" aria-label="解除歌词关联" title="解除本地歌词关联" onClick={()=>void save(null)}><X size={14}/></button>
      </> : !synced && <span>无时间轴</span>}
    </div>
  </div>
}

export function MiniMusic({song, line}: {song:IslandSong; line:string}) {
  return <><Cover song={song}/><span className="si-mini-track">{line || song.title}</span>
    {song.titleOnly ? <Music2 size={16}/> : song.playing ?
      <span className="si-meter" aria-hidden="true"><i/><i/><i/><i/><i/></span> : <Pause size={13} fill="currentColor"/>}
  </>
}