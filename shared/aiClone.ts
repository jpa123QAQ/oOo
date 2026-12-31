import { conversationPlainText, conversationTimestamp, type ConversationAnalysisMessage } from './relationshipAnalysis'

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
  messageCount: number
  firstTime: number | null
  lastTime: number | null
  aiConfigured: boolean
  approval: string
  prepared: boolean
  storageWarning?: string
}
export type CloneProgress = {
  approval: string
  phase: 'reading' | 'history' | 'reply' | 'retry'
  messages: number
  through?: number
  retrying?: boolean
}

export function createCloneStats() {
  let messageCount = 0
  let sampleCount = 0
  let characters = 0
  let questionCount = 0
  let shortCount = 0
  let exclamationCount = 0
  let emojiCount = 0
  let firstTime: number | null = null
  let lastTime: number | null = null

  function add(message: ConversationAnalysisMessage) {
    messageCount++
    const time = conversationTimestamp(message.createTime)
    if (Number.isFinite(time) && time > 0 && time < 253_402_300_800) {
      firstTime = Math.min(firstTime ?? time, time)
      lastTime = Math.max(lastTime ?? time, time)
    }
    if (message.isSend !== 0 || message.localType % 0x1_0000_0000 !== 1) return
    const text = conversationPlainText(message.parsedContent)
    if (!text) return
    let length = 0
    for (const _character of text) length++
    characters += length
    if (length <= 12) shortCount++
    if (/[?？]/.test(text)) questionCount++
    if (/[!！]/.test(text)) exclamationCount++
    if (/\p{Extended_Pictographic}/u.test(text)) emojiCount++
    sampleCount++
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
    return { style, messageCount, firstTime, lastTime }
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
