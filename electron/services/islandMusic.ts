import { app } from 'electron'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import type { IslandSong } from '../../shared/island'
import { ConfigService } from './config'
import { updateIslandSong } from '../windows/notificationWindow'

let helper: ChildProcessWithoutNullStreams | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let failures = 0

function sanitize(input: unknown): IslandSong | null {
  if (!input || typeof input !== 'object') return null
  const v = input as Record<string,unknown>
  if (typeof v.title !== 'string' || !v.title.trim()) return null
  const str = (s:unknown) => typeof s === 'string' ? s.slice(0,220) : ''
  const ms = (n:unknown) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : 0
  const cover = typeof v.cover === 'string' && v.cover.length < 64000 &&
    /^\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(v.cover) ? 'data:image/jpeg;base64,' + v.cover : ''
  const now = Date.now()
  const stamp = ms(v.updated)
  return { titleOnly: v.titleOnly === true, title: str(v.title), artist: str(v.artist), player: str(v.player), cover,
    duration: ms(v.duration), position: ms(v.position), playing: v.playing === true,
    rate: Math.min(8, ms(v.rate) || 1), updated: stamp > 0 && stamp <= now ? stamp : now }
}

export function stopIslandMusic() {
  if (retry) clearTimeout(retry)
  retry = undefined
  failures = 0
  const running = helper
  helper = undefined
  if (running) {
    running.stdin.end()
    running.kill()
  }
  updateIslandSong(null)
}

export function syncIslandMusic() {
  if (process.platform !== 'win32' || process.env.WEFLOW_SYNTHETIC_TEST === '1') return
  const config = ConfigService.getInstance().getNotificationSettings()
  if (config.notificationStyle !== 'island' || config.notificationIslandPinned === false ||
      config.notificationIslandMusic === false) {
    stopIslandMusic()
    return
  }
  if (helper || retry || failures > 2) return
  const dir = app.isPackaged ? process.resourcesPath : app.getAppPath()
  const path = join(dir, 'resources', 'island', 'oOo.Media.exe')
  const child = spawn(path, [], {windowsHide:true, shell:false, stdio:'pipe'}) as
    ChildProcessWithoutNullStreams & { once(event: 'error' | 'close', listener: () => void): unknown }
  helper = child
  const started = Date.now()
  let received = false
  let buffered = ''
  child.stdout.setEncoding('utf8')
  child.stderr.resume()
  child.stdin.on('error', () => {})
  const receive = (line:string) => {
    if (child !== helper || line.length > 70000) return
    try {
      const frame = JSON.parse(line)
      const track = sanitize(frame)
      if (frame !== null && !track) return
      received = true
      updateIslandSong(track)
    } catch { /* Ignore an incomplete frame, never log media content. */ }
  }
  child.stdout.on('data', (chunk:string) => {
    buffered += chunk
    let newline: number
    while ((newline = buffered.indexOf('\n')) >= 0) {
      receive(buffered.slice(0,newline))
      buffered = buffered.slice(newline+1)
    }
    if (buffered.length > 70000) buffered = ''
  })
  const finish = () => {
    if (child !== helper) return
    helper = undefined
    updateIslandSong(null)
    if (received && Date.now() - started >= 60_000) failures = 0
    if (++failures <= 2) {
      retry = setTimeout(() => { retry = undefined; syncIslandMusic() }, 5000 * failures)
      retry.unref()
    }
  }
  child.once('error',finish)
  child.once('close',finish)
}