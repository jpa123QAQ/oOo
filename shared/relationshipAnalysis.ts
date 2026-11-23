export const RELATIONSHIP_SAMPLE_LIMIT = 240
export const RELATIONSHIP_MODEL_EXCERPTS = 16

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
  context: string
  latest: RelationshipExcerpt[]
  replies: RelationshipReply[]
}

type SampleMessage = {
  isSend: number | null
  localType: number
  createTime: number
  sortSeq?: number
  localId?: number
  parsedContent?: string
}

const regularTypes = new Set([1, 3, 34, 42, 43, 47, 48, 49, 50])
const threadGap = 8 * 60 * 60

function usableText(value?: string): string {
  const text = String(value || '').replace(/\s+/g, ' ').trim()
  if (/^(?:<|&lt;)(?:\?xml|msg\b|sysmsg\b|appmsg\b)/i.test(text)) return ''
  return text.slice(0, 260)
}

function median(values: number[]) {
  if (values.length < 2) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function replyIdeas(latest: RelationshipExcerpt | undefined, lastSide?: RelationshipSide) {
  if (!latest) return {
    context: '这段记录里没有可用的对方文字。可以从一个容易回答的话题开始。',
    replies: [
      { label: '轻松开场', text: '最近怎么样？有空的时候想听听你近来在忙什么。' },
      { label: '接上近况', text: '想起上次你提到的那件事，后来进展还顺利吗？' }
    ],
  }
  if (lastSide === 'self') return {
    context: '最近识别到的消息是你发出的。如果想补充，可以留下一句让对方有空再答的话。',
    replies: [
      { label: '留出空间', text: '你可以先忙，有空我们再接着聊。' },
      { label: '轻轻补充', text: '刚才那条还有一点我想说明，等你方便我再跟你说。' }
    ],
  }
  const text = latest.text
  if (/(难受|委屈|难过|压力|心累|不舒服|撑不住|失望|担心|很烦|好累)/.test(text)) return {
    context: '对方最近的文字提到了不适或压力。先回应他们说到的感受，再确认他们需要什么。',
    replies: [
      { label: '先听一听', text: '听起来这件事让你挺不好受的。我在，你愿意说说吗？' },
      { label: '确认需要', text: '我想陪你理一理。你现在更想有人听，还是想一起想想办法？' }
    ],
  }
  if (/(误会|生气|没说清|不接受|我不喜欢|让我介意|话太重)/.test(text)) return {
    context: '最近的文字里有澄清或不满的表达。可以先复述你理解到的重点，让对方纠正。',
    replies: [
      { label: '澄清理解', text: '我想确认自己有没有理解对。你最在意的是哪一部分？我愿意听清楚。' },
      { label: '缓和语气', text: '这件事我想认真聊。刚才如果我的表达不清楚，我可以重新说一遍。' }
    ],
  }
  if (/[?？]|(?:方便吗|可以吗|怎么样|有没有|什么时候|你觉得)/.test(text)) return {
    context: '对方最近提出了问题。先给出你能确定的答复，再补充你需要确认的细节。',
    replies: [
      { label: '认真接话', text: '我想认真答你。你最希望我先说说哪一部分？' },
      { label: '需要一点时间', text: '我看到了。这件事我想先确认一下，确定了就来跟你说。' }
    ],
  }
  if (/(谢谢|感谢|辛苦了|多亏)/.test(text)) return {
    context: '对方最近表达了感谢。可以简单接住，也可以回应你在意的具体部分。',
    replies: [
      { label: '简短回应', text: '不客气，能帮上忙我也挺开心的。' },
      { label: '继续交流', text: '也谢谢你愿意告诉我这件事。后来还顺利吗？' }
    ],
  }
  return {
    context: '从对方刚提到的内容中挑一个细节接话，有助于把话题落到具体的事情上。',
    replies: [
      { label: '自然接话', text: '我在看你刚说的那件事。后来怎么样了？' },
      { label: '邀请多说一点', text: '这个我挺想多听一点。你当时是怎么想的？' }
    ],
  }
}

export function analyzeRelationship(rows: SampleMessage[]): RelationshipAnalysis {
  const messages = { self: 0, peer: 0 }
  const openers = { self: 0, peer: 0 }
  const gaps: Record<RelationshipSide, number[]> = { self: [], peer: [] }
  const days = new Set<string>()
  const latest: RelationshipExcerpt[] = []
  const sample = rows
    .map(row => ({
      row,
      type: row.localType % 0x1_0000_0000,
      time: Math.floor(row.createTime > 10_000_000_000 ? row.createTime / 1000 : row.createTime)
    }))
    .filter(({ row, type, time }) => (row.isSend === 0 || row.isSend === 1) && regularTypes.has(type) &&
      Number.isFinite(time) && time > 0 && time < 253_402_300_800)
    .sort((a, b) => a.time - b.time || (a.row.sortSeq || 0) - (b.row.sortSeq || 0) || (a.row.localId || 0) - (b.row.localId || 0))
  let previous: { side: RelationshipSide; time: number } | undefined
  let lastPeer: RelationshipExcerpt | undefined
  for (const { row, type, time } of sample) {
    const side: RelationshipSide = row.isSend === 1 ? 'self' : 'peer'
    const date = new Date(time * 1000)
    days.add([date.getFullYear(), date.getMonth(), date.getDate()].join('/'))
    messages[side]++
    if (previous) {
      const gap = time - previous.time
      if (gap >= threadGap) openers[side]++
      else if (side !== previous.side && gap >= 0) gaps[side].push(gap)
    }
    if (type === 1) {
      const text = usableText(row.parsedContent)
      if (text) {
        const excerpt = { side, time, text }
        latest.push(excerpt)
        if (side === 'peer') lastPeer = excerpt
      }
    }
    previous = { side, time }
  }
  const total = messages.self + messages.peer
  const observation = total === 0
    ? '目前没有足够的两人聊天记录。'
    : messages.self === 0 || messages.peer === 0
      ? '这段样本只记录到一方的发言，暂时看不出双方的互动节奏。'
      : `这段记录里，双方在 ${days.size} 天有交流。${openers.self + openers.peer > 0 ? `相隔 8 小时再开聊的 ${openers.self + openers.peer} 次里，你开启 ${openers.self} 次，对方开启 ${openers.peer} 次。` : '这些消息主要集中在连续的对话里。'}`
  return {
    inspected: rows.length,
    firstTime: sample[0]?.time ?? null,
    lastTime: previous?.time ?? null,
    days: days.size,
    messages,
    openers,
    replyTimes: {
      self: { medianSeconds: median(gaps.self), samples: gaps.self.length },
      peer: { medianSeconds: median(gaps.peer), samples: gaps.peer.length },
    },
    observation,
    latest: latest.slice(-RELATIONSHIP_MODEL_EXCERPTS),
    ...replyIdeas(lastPeer, previous?.side),
  }
}
