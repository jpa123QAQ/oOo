export const RELATIONSHIP_MODEL_EXCERPTS = 16
export const RELATIONSHIP_RANGES = [
  { id: 'all', label: '全部历史', days: 0 },
  { id: 'year', label: '最近一年', days: 365 },
  { id: 'half-year', label: '最近半年', days: 180 },
  { id: 'quarter', label: '最近三个月', days: 90 },
  { id: 'month', label: '最近一月', days: 30 },
  { id: 'week', label: '最近一周', days: 7 },
] as const
export type RelationshipRange = typeof RELATIONSHIP_RANGES[number]['id']

export function relationshipRangeBounds(range: RelationshipRange, now = new Date()) {
  const days = RELATIONSHIP_RANGES.find(option => option.id === range)?.days ?? 0
  if (!days) return { beginTimestamp: 0, endTimestamp: 0 }
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1)
  return { beginTimestamp: Math.floor(start.getTime() / 1000), endTimestamp: Math.floor(now.getTime() / 1000) }
}

export type RelationshipSide = 'self' | 'peer'
export type RelationshipExcerpt = {
  side: RelationshipSide
  time: number
  text: string
}
export type RelationshipReply = { label: string; text: string }
export type RelationshipAdvice = { reading: string; replies: RelationshipReply[] }
export type RelationshipAnalysis = {
  inspected: number
  firstTime: number | null
  lastTime: number | null
  days: number
  messages: Record<RelationshipSide, number>
  openers: Record<RelationshipSide, number>
  replyTimes: Record<RelationshipSide, { medianSeconds: number | null; samples: number }>
  observation: string
  latest: RelationshipExcerpt[]
}

export type ConversationAnalysisMessage = {
  isSend: number | null
  localType: number
  createTime: number
  sortSeq?: number
  localId?: number
  parsedContent?: string
}

const regularTypes = new Set([1, 3, 34, 42, 43, 47, 48, 49, 50])
const threadGap = 8 * 60 * 60

export function conversationPlainText(value?: string): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  if (/^(?:<|&lt;)(?:\?xml|msg\b|sysmsg\b|appmsg\b)/i.test(text)) return ''
  return text
}

export function conversationTimestamp(value: number) {
  return Math.floor(value > 10_000_000_000 ? value / 1000 : value)
}

function summarizeGaps(gaps: Map<number, number>, samples: number) {
  if (samples < 2) return { medianSeconds: null, samples }
  const lower = Math.floor((samples - 1) / 2)
  const upper = Math.floor(samples / 2)
  let seen = 0
  let first: number | undefined
  for (const gap of [...gaps.keys()].sort((a, b) => a - b)) {
    seen += gaps.get(gap)!
    if (seen > lower) first ??= gap
    if (seen > upper) return { medianSeconds: ((first ?? gap) + gap) / 2, samples }
  }
  return { medianSeconds: null, samples }
}

export function defaultRelationshipTarget(excerpts: RelationshipExcerpt[]) {
  for (let index = excerpts.length - 1; index >= 0; index--) {
    if (excerpts[index].side === 'peer') return index
  }
  return excerpts.length - 1
}

// The database supplies ascending batches. Retain only recent text and a
// histogram of gaps shorter than eight hours, even for very long conversations.
export function createRelationshipAnalysis() {
  const messages = { self: 0, peer: 0 }
  const openers = { self: 0, peer: 0 }
  const gaps = { self: new Map<number, number>(), peer: new Map<number, number>() }
  const gapCounts = { self: 0, peer: 0 }
  const latest: RelationshipExcerpt[] = []
  let days = 0
  let nextDay = 0
  let inspected = 0
  let firstTime: number | null = null
  let previous: { side: RelationshipSide; time: number } | undefined

  function add(row: ConversationAnalysisMessage) {
    inspected++
    const type = row.localType % 0x1_0000_0000
    const time = conversationTimestamp(row.createTime)
    if ((row.isSend !== 0 && row.isSend !== 1) || !regularTypes.has(type) ||
      !Number.isFinite(time) || time <= 0 || time >= 253_402_300_800) return
    firstTime ??= time
    const side: RelationshipSide = row.isSend === 1 ? 'self' : 'peer'
    if (time >= nextDay) {
      days++
      const date = new Date(time * 1000)
      nextDay = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime() / 1000
    }
    messages[side]++
    if (previous) {
      const gap = time - previous.time
      if (gap >= threadGap) openers[side]++
      else if (side !== previous.side && gap >= 0) {
        gapCounts[side]++
        gaps[side].set(gap, (gaps[side].get(gap) ?? 0) + 1)
      }
    }
    if (type === 1) {
      const text = conversationPlainText(row.parsedContent).slice(0, 260)
      if (text) {
        const excerpt = { side, time, text }
        if (latest.length === RELATIONSHIP_MODEL_EXCERPTS) latest.shift()
        latest.push(excerpt)
      }
    }
    previous = { side, time }
  }
  function finish(): RelationshipAnalysis {
    const total = messages.self + messages.peer
    const observation = total === 0
      ? '这个时间范围内没有可分析的两人聊天记录。'
      : messages.self === 0 || messages.peer === 0
        ? '这段样本只记录到一方的发言，暂时看不出双方的互动节奏。'
        : `这段记录里，双方在 ${days} 天有交流。${openers.self + openers.peer > 0 ? `相隔 8 小时再开聊的 ${openers.self + openers.peer} 次里，你开启 ${openers.self} 次，对方开启 ${openers.peer} 次。` : '这些消息主要集中在连续的对话里。'}`
    return {
      inspected,
      firstTime,
      lastTime: previous?.time ?? null,
      days,
      messages,
      openers,
      replyTimes: { self: summarizeGaps(gaps.self, gapCounts.self), peer: summarizeGaps(gaps.peer, gapCounts.peer) },
      observation,
      latest,
    }
  }
  return { add, finish }
}

export function analyzeRelationship(rows: ConversationAnalysisMessage[]): RelationshipAnalysis {
  const accumulator = createRelationshipAnalysis()
  const ordered = rows.slice().sort((a, b) => conversationTimestamp(a.createTime) - conversationTimestamp(b.createTime) ||
    (a.sortSeq || 0) - (b.sortSeq || 0) || (a.localId || 0) - (b.localId || 0))
  for (const row of ordered) accumulator.add(row)
  return accumulator.finish()
}
