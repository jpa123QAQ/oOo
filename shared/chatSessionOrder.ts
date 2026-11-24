export const WECHAT_PINNED_CONTACT_FLAG = 1 << 11

type SessionOrder = { isPinned?: boolean; lastTimestamp?: number; sortTimestamp?: number }

export function sessionActivityTime({ lastTimestamp, sortTimestamp }: SessionOrder): number {
  const value = Number(lastTimestamp || sortTimestamp || 0)
  return Number.isFinite(value) ? (value > 10_000_000_000 ? Math.floor(value / 1000) : value) : 0
}

export function compareChatSessions(left: SessionOrder, right: SessionOrder): number {
  return Number(right.isPinned === true) - Number(left.isPinned === true) ||
    sessionActivityTime(right) - sessionActivityTime(left)
}
