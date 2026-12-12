import { createCloneStats, type CloneProgress } from '../../shared/aiClone'
import { redactConversationText } from '../../shared/conversationRedaction'
import { conversationPlainText, type ConversationAnalysisMessage } from '../../shared/relationshipAnalysis'

const HISTORY_BATCH_BYTES = 24 * 1024
const STYLE_NOTE_LIMIT = 1800

type HistoryEntry = {
  number: number
  speaker: 'self' | 'peer' | 'system' | 'unknown'
  type: number
  text: string
  continuation?: true
  continues?: true
}

function projectMessage(row: ConversationAnalysisMessage, number: number): HistoryEntry {
  const type = row.localType % 0x1_0000_0000
  const speaker = type === 10000 || type === 10002 ? 'system'
    : row.isSend === 1 ? 'self' : row.isSend === 0 ? 'peer' : 'unknown'
  const parsed = conversationPlainText(row.parsedContent)
  // Keep a typed record for unavailable media. Raw XML can contain paths,
  // tokens and protocol metadata, so only the parsed message text is used.
  return {
    number,
    speaker,
    type,
    text: redactConversationText(parsed) || (type === 1 ? '[空白文字]' : '[仅有消息类型]')
  }
}

function splitEntry(entry: HistoryEntry): [HistoryEntry, HistoryEntry] | undefined {
  if (entry.text.length < 2) return
  let middle = Math.floor(entry.text.length / 2)
  const character = entry.text.charCodeAt(middle)
  if (character >= 0xdc00 && character <= 0xdfff) middle--
  if (middle === 0) return
  return [{ ...entry, text: entry.text.slice(0, middle), continues: true }, {
    ...entry, text: entry.text.slice(middle), continuation: true
  }]
}

export async function prepareCloneHistory(options: {
  scan(onBatch: (rows: ConversationAnalysisMessage[]) => Promise<void>): Promise<void>
  summarize(memory: string, entries: HistoryEntry[]): Promise<string>
  classifyError(error: unknown): 'context' | 'timeout' | 'other'
  onProgress(progress: Omit<CloneProgress, 'approval'>): void
  signal: AbortSignal
}) {
  const stats = createCloneStats()
  let number = 0
  let memory = ''
  let batch: HistoryEntry[] = []
  let bytes = 2
  let budget = HISTORY_BATCH_BYTES
  let completed = 0
  let batchLimit = 320

  async function analyze(entries: HistoryEntry[], retrying = false) {
    options.signal.throwIfAborted()
    const last = entries[entries.length - 1]
    options.onProgress({ phase: 'history', messages: completed, through: last.number, retrying })
    try {
      const summary = redactConversationText(await options.summarize(memory, entries)).slice(0, STYLE_NOTE_LIMIT)
      options.signal.throwIfAborted()
      if (!summary) throw new Error('empty history summary')
      memory = summary
      completed = last.number - (last.continues ? 1 : 0)
      options.onProgress({ phase: 'reading', messages: completed, through: number })
    } catch (error) {
      options.signal.throwIfAborted()
      const kind = options.classifyError(error)
      if (kind === 'other' || (kind === 'timeout' && retrying)) throw error
      budget = Math.max(1024, Math.floor(budget / 2))
      if (kind === 'timeout') batchLimit = Math.max(24, Math.floor(batchLimit / 2))
      const isRetry = kind === 'timeout' || retrying
      if (entries.length > 1) {
        const middle = Math.floor(entries.length / 2)
        await analyze(entries.slice(0, middle), isRetry)
        await analyze(entries.slice(middle), isRetry)
        return
      }
      // Bound retries if a model cannot even fit the fixed instructions.
      const split = entries[0].text.length > 160 ? splitEntry(entries[0]) : undefined
      if (!split) throw error
      await analyze([split[0]], isRetry)
      await analyze([split[1]], isRetry)
    }
  }

  async function flush() {
    if (!batch.length) return
    await analyze(batch)
    batch = []
    bytes = 2
  }

  async function append(entry: HistoryEntry) {
    const size = Buffer.byteLength(JSON.stringify(entry)) + 1
    if (bytes + size > budget) await flush()
    if (size + 2 > budget) {
      const split = splitEntry(entry)
      if (!split) throw new Error('could not divide history entry')
      await append(split[0])
      await append(split[1])
      return
    }
    batch.push(entry)
    bytes += size
    if (batch.length >= (memory ? batchLimit : 24)) await flush()
  }

  await options.scan(async rows => {
    options.onProgress({ phase: 'reading', messages: completed, through: number + rows.length })
    for (const row of rows) {
      options.signal.throwIfAborted()
      stats.add(row)
      await append(projectMessage(row, ++number))
    }
  })
  await flush()
  return { ...stats.finish(), memory }
}
