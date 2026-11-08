import type { ChatSession } from '../types/models'

function sameSession(previous: ChatSession, next: ChatSession): boolean {
  if (previous === next) return true
  // Session rows contain scalar metadata. A future object field is compared by
  // identity, so a change is never hidden by an incomplete list of field names.
  const previousKeys = Object.keys(previous), nextKeys = Object.keys(next)
  let sameKeys = previousKeys.length === nextKeys.length
  for (let index = 0; index < previousKeys.length; index++) {
    const key = previousKeys[index]
    if (!Object.is(previous[key as keyof ChatSession], next[key as keyof ChatSession])) return false
    if (key !== nextKeys[index]) sameKeys = false
  }
  if (sameKeys) return true
  for (const key of nextKeys) {
    if (!Object.is(previous[key as keyof ChatSession], next[key as keyof ChatSession])) return false
  }
  return true
}

/** Keep unchanged rows and arrays stable across IPC refreshes, in incoming order. */
export function reconcileLiveSessions(current: ChatSession[], incoming: ChatSession[]): ChatSession[] {
  if (current === incoming) return current
  const previous = new Map(current.map(session => [session.username, session]))
  let unchanged = current.length === incoming.length
  const result = incoming.map((session, index) => {
    const old = previous.get(session.username)
    const row = old && sameSession(old, session) ? old : session
    if (row !== current[index]) unchanged = false
    return row
  })
  return unchanged ? current : result
}
