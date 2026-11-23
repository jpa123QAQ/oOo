export const CLONE_TURN_LIMIT = 9
export const CLONE_TEXT_LIMIT = 600
export const CLONE_FOLLOW_UP_MS = 25_000

export type CloneTurn = { role: 'self' | 'simulation'; text: string }
export type CloneTrigger = 'reply' | 'proactive'
export type CloneProfile = {
  sampleCount: number
  averageLength: number
  questionCount: number
  aiConfigured: boolean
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
