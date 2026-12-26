import type { ChatSession } from '../types/models'

export function hasSessionActivity(previous: ChatSession | undefined, session: ChatSession): boolean {
  return !previous || previous.lastTimestamp !== session.lastTimestamp ||
    previous.summary !== session.summary || previous.lastMsgType !== session.lastMsgType ||
    previous.lastMsgSender !== session.lastMsgSender || previous.unreadCount !== session.unreadCount
}

function normalizeAccountId(value?: string): string {
  return String(value ?? '').trim().toLowerCase().replace(/^accountid_/, '').replace(/_[a-z0-9]{4}$/, '')
}

export function hasIncomingSessionActivity(previous: ChatSession | undefined, session: ChatSession): boolean {
  if (!session.lastTimestamp || session.isMuted || session.isFolded ||
    session.username.toLowerCase().includes('placeholder_foldgroup')) return false
  const sender = normalizeAccountId(session.lastMsgSender)
  const self = normalizeAccountId(session.selfAccountId)
  if (sender && self && sender === self) return false
  if (!previous) return session.unreadCount > 0
  if (session.lastTimestamp < previous.lastTimestamp) return false
  if (session.unreadCount > previous.unreadCount) return true
  // An unread counter can stay the same after an older message was read.
  // A desktop conversation can also mark a new incoming message read at once.
  if (session.lastTimestamp > previous.lastTimestamp) return session.unreadCount > 0 || Boolean(sender && self)
  return session.unreadCount > 0 &&
    (session.summary !== previous.summary || session.lastMsgSender !== previous.lastMsgSender) &&
    session.lastMsgType !== 10000 && session.lastMsgType !== 10002
}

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
  if (!current.length) return incoming.length ? incoming : current
  // Most refreshes keep the order. Allocate the lookup only after a move,
  // and copy the output only from the first changed row onwards.
  let previous: Map<string, ChatSession> | undefined
  let result: ChatSession[] | undefined
  for (let i = 0; i < incoming.length; i++) {
    const session = incoming[i]
    let old: ChatSession | undefined = current[i]
    if (old?.username !== session.username) {
      if (!previous) {
        previous = new Map()
        for (const row of current) previous.set(row.username, row)
      }
      old = previous.get(session.username)
    }
    const row = old && sameSession(old, session) ? old : session
    if (!result && row !== current[i]) result = current.slice(0, i)
    if (result) result.push(row)
  }
  return result ?? (current.length === incoming.length ? current : current.slice(0, incoming.length))
}

/** Status hydration follows the list request. Keep a known value until an
 * explicit update arrives, including an explicit false. */
export function mergeSessionStatus(previous: ChatSession, next: ChatSession): ChatSession {
  const isMuted = next.isMuted ?? previous.isMuted
  const isFolded = next.isFolded ?? previous.isFolded
  const merged = isMuted === next.isMuted && isFolded === next.isFolded
    ? next : { ...next, isMuted, isFolded }
  return sameSession(previous, merged) ? previous : merged
}
