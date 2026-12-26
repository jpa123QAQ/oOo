// Time is derived from a wall-clock anchor, never from the number of delivered ticks.
export const islandMinutes = [1, 5, 15, 25, 45, 0] as const
export type IslandTimer = { minutes: number; elapsed: number; startedAt: number | null }

export function freshTimer(minutes = 25): IslandTimer {
  return { minutes, elapsed: 0, startedAt: null }
}

export function restoreTimer(raw: string | null): IslandTimer {
  try {
    const v = raw && JSON.parse(raw)
    if (v && islandMinutes.some(n => n === v.minutes) && Number.isSafeInteger(v.elapsed) && v.elapsed >= 0 &&
        (v.startedAt === null || (Number.isSafeInteger(v.startedAt) && v.startedAt > 0))) {
      return { minutes: v.minutes, elapsed: v.elapsed, startedAt: v.startedAt }
    }
  } catch { /* Ignore a malformed or older session snapshot. */ }
  return freshTimer()
}

export function timerView(value: IslandTimer, now: number) {
  const limit = value.minutes * 60000
  const elapsed = value.elapsed + (value.startedAt === null ? 0 : Math.max(0, now - value.startedAt))
  const done = limit > 0 && elapsed >= limit
  const seconds = limit ? Math.max(0, Math.ceil((limit - elapsed) / 1000)) : Math.floor(elapsed / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  const text = (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') +
    two(Math.floor(seconds / 60) % 60) + ':' + two(seconds % 60)
  return {
    text, elapsed, done,
    active: elapsed > 0 || value.startedAt !== null,
    running: value.startedAt !== null && !done,
    fraction: limit ? Math.max(0, 1 - elapsed / limit) : (elapsed % 60000) / 60000
  }
}

export function toggleTimer(value: IslandTimer, now: number): IslandTimer {
  const { done, elapsed, running } = timerView(value, now)
  return { minutes: value.minutes, elapsed: done ? 0 : elapsed, startedAt: running ? null : now }
}
