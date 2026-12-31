// The session list uses epoch seconds after sessionActivityTime() normalization.
export function formatSessionTime(seconds: number, now = Date.now()): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const elapsed = now - seconds * 1000
  if (elapsed < 60_000) return '刚刚'
  if (elapsed < 3_600_000) return Math.floor(elapsed / 60_000) + '分钟前'
  if (elapsed < 86_400_000) return Math.floor(elapsed / 3_600_000) + '小时前'
  const date = new Date(seconds * 1000)
  const year = date.getFullYear()
  const prefix = year === new Date(now).getFullYear() ? '' : year + '/'
  return prefix + (date.getMonth() + 1) + '/' + date.getDate()
}

export function nextSessionLabelAt(seconds:number, now:number):number {
  if (!Number.isFinite(seconds) || seconds <= 0) return Infinity
  const base = seconds * 1000
  const elapsed = Math.max(0, now - base)
  if (elapsed < 86_400_000) {
    const step = elapsed < 3_600_000 ? 60_000 : 3_600_000
    return base + (Math.floor(elapsed / step) + 1) * step
  }
  const year = new Date(now).getFullYear()
  return new Date(base).getFullYear() === year ? new Date(year + 1, 0, 1).getTime() : Infinity
}

// One timer for the mounted rows. Only subscribers at a label boundary get a
// notification. After sleep or when returning to the window, resync all rows.
type Row = {seconds:number; due:number; update:()=>void}
const active = new Set<Row>()
let timer: ReturnType<typeof setTimeout> | undefined
let scheduled = Infinity

function stopTimer() {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  scheduled = Infinity
}

function schedule(due:number) {
  if (due >= scheduled || document.hidden) return
  stopTimer()
  scheduled = due
  // Long waits must fit in a signed browser timeout.
  timer = setTimeout(() => tick(false), Math.min(2_147_000_000,Math.max(0,due-Date.now())))
}

function tick(force:boolean) {
  stopTimer()
  if (document.hidden) return
  const now = Date.now()
  let next = Infinity
  for (const row of active) {
    if (force || row.due <= now) {
      row.due = nextSessionLabelAt(row.seconds, now)
      row.update()
    }
    next = Math.min(next,row.due)
  }
  schedule(next)
}
const resume = () => tick(true)

export function subscribeSessionTime(seconds:number, update:()=>void) {
  if (!Number.isFinite(seconds) || seconds <= 0) return () => {}
  const row = {seconds, due:nextSessionLabelAt(seconds,Date.now()), update}
  if (active.size === 0) {
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('focus', resume)
  }
  active.add(row)
  schedule(row.due)
  return () => {
    active.delete(row)
    if (!active.size) {
      stopTimer()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('focus', resume)
    }
  }
}
