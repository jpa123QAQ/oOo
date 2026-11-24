import { conversationPlainText, conversationTimestamp, RELATIONSHIP_MODEL_EXCERPTS, type ConversationAnalysisMessage } from './relationshipAnalysis'

export const CLONE_TURN_LIMIT = 9
export const CLONE_TEXT_LIMIT = 600
export const CLONE_FOLLOW_UP_MS = 25_000

export type CloneTurn = { role: 'self' | 'simulation'; text: string }
export type CloneTrigger = 'reply' | 'proactive'
export type CloneStyle = {
  sampleCount: number
  averageLength: number
  questionCount: number
  shortCount: number
  exclamationCount: number
  emojiCount: number
}
export type CloneProfile = CloneStyle & {
  firstTime: number | null
  lastTime: number | null
  aiConfigured: boolean
}

export function createCloneSamples() {
  type Example = { index: number; text: string }
  const first: Example[] = []
  const middle: Example[] = []
  const recent: Example[] = []
  const firstLimit = 2
  const recentLimit = 6
  const middleLimit = RELATIONSHIP_MODEL_EXCERPTS - firstLimit - recentLimit
  let stride = 1
  let sampleCount = 0
  let characters = 0
  let questionCount = 0
  let shortCount = 0
  let exclamationCount = 0
  let emojiCount = 0
  let firstTime: number | null = null
  let lastTime: number | null = null

  function add(message: ConversationAnalysisMessage) {
    if (message.isSend !== 0 || message.localType % 0x1_0000_0000 !== 1) return
    const time = conversationTimestamp(message.createTime)
    if (!Number.isFinite(time) || time <= 0 || time >= 253_402_300_800) return
    const text = conversationPlainText(message.parsedContent)
    if (!text) return
    let length = 0
    for (const _character of text) length++
    characters += length
    if (length <= 12) shortCount++
    if (/[?？]/.test(text)) questionCount++
    if (/[!！]/.test(text)) exclamationCount++
    if (/\p{Extended_Pictographic}/u.test(text)) emojiCount++
    firstTime ??= time
    lastTime = time
    const example = { index: ++sampleCount, text: text.slice(0, 260) }
    if (first.length < firstLimit) first.push(example)
    if (example.index % stride === 0) {
      middle.push(example)
      // Double the spacing to keep coverage from the first chats through now.
      if (middle.length > middleLimit) {
        stride *= 2
        for (let index = middle.length - 1; index >= 0; index--) {
          if (middle[index].index % stride !== 0) middle.splice(index, 1)
        }
      }
    }
    if (recent.length === recentLimit) recent.shift()
    recent.push(example)
  }

  function finish() {
    const style: CloneStyle = {
      sampleCount,
      averageLength: sampleCount ? Math.round(characters / sampleCount) : 0,
      questionCount,
      shortCount,
      exclamationCount,
      emojiCount,
    }
    const examples = [...new Map([...first, ...middle, ...recent].map(example => [example.index, example])).values()]
      .sort((a, b) => a.index - b.index)
      .map(example => example.text)
    return { style, examples, firstTime, lastTime }
  }
  return { add, finish }
}

export function validateCloneTurns(input: unknown, trigger: CloneTrigger = 'reply'): CloneTurn[] | null {
  if (!Array.isArray(input) || input.length > CLONE_TURN_LIMIT) return null
  const turns: CloneTurn[] = []
  for (const value of input) {
    if ((value?.role !== 'self' && value?.role !== 'simulation') || typeof value.text !== 'string' || value.text.length > CLONE_TEXT_LIMIT || !value.text.trim()) return null
    turns.push({ role: value.role, text: value.text.trim() })
  }
  if (trigger === 'reply' && turns[turns.length - 1]?.role !== 'self') return null
  return turns
}
