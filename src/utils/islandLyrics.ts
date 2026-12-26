import type { IslandSong } from '../../shared/island'

export interface LyricCue { ms: number; text: string }
export interface LyricSheet { lines: LyricCue[]; shift: number }
export function songTime(song: IslandSong, now: number) {
  const delta = song.playing && song.updated > 0 ? Math.max(0, now - song.updated) * song.rate : 0
  return Math.max(0, Math.min(song.duration || Infinity, song.position + delta))
}

export function lyricIndex(lines: LyricCue[], currentMs: number): number {
  let lo = 0, hi = lines.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (lines[mid].ms <= currentMs) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

// LRC [mm:ss.xx], [mm:ss.xxx], repeated timestamps and parallel translations.
// Positive LRC offset advances the words. Never interpret imported markup as HTML.
export function parseLrc(text: string): LyricSheet {
  if (text.length > 512 * 1024) throw new Error('歌词文件过大')
  const shift = Number(text.match(/\[offset:\s*([+-]?\d{1,7})\s*\]/i)?.[1] ?? 0)
  const cues = new Map<number, string>()
  let entries = 0
  for (const line of text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)) {
    const pattern = /\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g
    const stamps = Array.from(line.matchAll(pattern))
    if (!stamps.length) continue
    const content = line.replace(pattern,'').replace(/<\d{1,4}:\d\d(?:[.:]\d{1,3})?>/g,'').trim().slice(0,400)
    for (const m of stamps) {
      if (++entries > 6000) throw new Error('歌词时间标签过多')
      const ms = (+m[1] * 60 + +m[2]) * 1000 + Number((m[3] || '').padEnd(3,'0')) - shift
      const prior = cues.get(ms)
      if (prior && (!content || prior === content)) continue
      cues.set(ms, prior ? (prior + ' / ' + content).slice(0,400) : content)
    }
  }
  const lines = [...cues].map(([ms,text]) => ({ms,text})).sort((a,b) => a.ms-b.ms)
  if (!lines.some(c=>c.text)) throw new Error('请选择带时间标签的 LRC')
  return {lines,shift:0}
}

export async function readLrc(file: File) {
  if (!/\.lrc$/i.test(file.name)) throw new Error('请选择 LRC 文件')
  if (file.size > 512 * 1024) throw new Error('请选择 512 KB 以内的 LRC')
  const buf = new Uint8Array(await file.arrayBuffer())
  const encoding = buf[0]===0xff && buf[1]===0xfe ? 'utf-16le' : buf[0]===0xfe && buf[1]===0xff ? 'utf-16be' : 'utf-8'
  let text: string
  try { text = new TextDecoder(encoding,{fatal:true}).decode(buf) }
  catch { text = new TextDecoder('gb18030').decode(buf) }
  return parseLrc(text)
}

export function trackKey(song: IslandSong) {
  return JSON.stringify([song.title.trim().normalize('NFC'), song.artist.trim().normalize('NFC')])
}

// A separate database stores only explicitly imported lyrics and timing edits.
// Looking up a song does not create an entry or a playback history.
let db: Promise<IDBDatabase> | undefined
export async function localLyrics(key: string, value?: LyricSheet | null): Promise<LyricSheet | null> {
  if (!db) db = new Promise<IDBDatabase>((resolve,reject) => {
    const r = indexedDB.open('ooo-island-lyrics',1)
    r.onupgradeneeded = () => r.result.createObjectStore('songs')
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => { db = undefined; reject(r.error) }
  })
  const handle = await db
  return new Promise((resolve,reject) => {
    const tx = handle.transaction('songs', value===undefined ? 'readonly':'readwrite')
    const store = tx.objectStore('songs')
    const read = value===undefined ? store.get(key) : null
    if (value === null) store.delete(key)
    else if (value !== undefined) store.put(value, key)
    tx.oncomplete = () => resolve(read ? read.result ?? null : value ?? null)
    tx.onabort = () => reject(tx.error)
  })
}
// Timestamp anchors stay in the notification renderer. No song history or
// player commands are needed to resume after the music view is interrupted.
export type LyricAnchor = { key: string; at: number; from: number | null }
export type LyricMemory = { current: LyricAnchor | null }

export function lyricLimit(sheet: LyricSheet) {
  // LRC has no reliable track duration. Leave the final cue visible briefly.
  return Math.max(4000, sheet.lines[sheet.lines.length - 1].ms - sheet.shift + 4000)
}

export function lyricClock(anchor: LyricAnchor | null, key: string, now: number, limit: number) {
  if (!anchor || anchor.key !== key) return { position: 0, running: false }
  const elapsed = anchor.from === null ? 0 : Math.max(0, now - anchor.from)
  const position = Math.min(limit, Math.max(0, anchor.at + elapsed))
  return { position, running: anchor.from !== null && position < limit }
}

// Blank timestamps delimit instrumental breaks. Step over them on manual jumps.
export function adjacentLyric(sheet: LyricSheet, index: number, step: -1 | 1): number | null {
  for (let i = index + step; i >= 0 && i < sheet.lines.length; i += step) {
    if (sheet.lines[i].text) return Math.max(0, sheet.lines[i].ms - sheet.shift)
  }
  return null
}
