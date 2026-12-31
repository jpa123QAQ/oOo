export const activityKinds = ['all', 'post', 'like', 'comment', 'liked', 'commented'] as const
export type ActivityKind = typeof activityKinds[number]
export const MAX_FOLLOWS = 200
export const ACTIVITY_PAGE = 40
// A bounded, account-local comparison window. Exclude ties at the boundary.
export const COMPARE_LIMIT = 512
export interface ActivityBaseline {
  stamp: string
  total: number
  cutoff: number
  tokens: string[]
}

export function validBaseline(value: unknown): value is ActivityBaseline {
  if (!value || typeof value !== 'object') return false
  const b = value as ActivityBaseline
  return typeof b.stamp === 'string' && /^[0-9a-f]{32}$/.test(b.stamp) &&
    Number.isSafeInteger(b.total) && b.total >= 0 &&
    Number.isSafeInteger(b.cutoff) && b.cutoff >= -1 &&
    Array.isArray(b.tokens) && b.tokens.length === Math.min(COMPARE_LIMIT,b.total) &&
    b.tokens.every(t => typeof t === 'string' && /^[0-9a-f]{16}$/.test(t))
}

export interface FriendActivityQuery {
  watched: string[]
  selected?: string
  kind?: ActivityKind
  keyword?: string
  offset?: number
  baseline?: ActivityBaseline
  changesOnly?: boolean
  /** Inclusive start of the selected local calendar day, in epoch seconds. */
  since?: number
}

export interface ActivityItem {
  kind: Exclude<ActivityKind, 'all'>
  postId: string
  author: string
  authorName: string
  postTime: number
  excerpt: string
  changed?: boolean
  likeCount: number
  commentCount: number
  actor?: string
  actorName?: string
  /** Seconds since epoch. Zero means the interaction itself has no reliable timestamp. */
  time: number
  comment?: string
  replyTo?: string
}

export type FriendActivityResult = {
  success: true
  stamps: {username: string; stamp: string}[]
  counts: Record<ActivityKind, number>
  items: ActivityItem[]
  baseline?: ActivityBaseline
  changedCount: number
  skipped: number
  unidentified: number
} | {success: false; error?: string}

export type ActivityDays = 0 | 7 | 30
export function activitySince(days:ActivityDays, now = Date.now()):number {
  if (!days) return 0
  const start = new Date(now)
  start.setHours(0,0,0,0)
  start.setDate(start.getDate() - (days-1))
  return Math.floor(start.getTime()/1000)
}

export function validActivityUser(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 &&
    value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value) &&
    !value.endsWith('@chatroom') && !value.startsWith('gh_')
}

export function validateActivityQuery(query: FriendActivityQuery) {
  if (!query || !Array.isArray(query.watched) || query.watched.length > MAX_FOLLOWS ||
      query.watched.some(id => !validActivityUser(id)) ||
      (query.selected !== undefined && !validActivityUser(query.selected)) ||
      (query.offset !== undefined && (!Number.isSafeInteger(query.offset) || query.offset < 0)) ||
      (query.keyword !== undefined && (typeof query.keyword !== 'string' || query.keyword.length > 128)) ||
      (query.since !== undefined && (!Number.isSafeInteger(query.since) || query.since < 0)) ||
      (query.baseline !== undefined && !validBaseline(query.baseline)) ||
      (query.changesOnly !== undefined && typeof query.changesOnly !== 'boolean') ||
      (query.kind !== undefined && !activityKinds.includes(query.kind))) {
    throw Error('朋友圈互动查询条件无效')
  }
}
