import { app, safeStorage } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { CLONE_TEXT_LIMIT, type CloneTurn } from '../../shared/aiClone'
import { atomicFile } from './rebuildTransferCommon'

const count = z.number().int().nonnegative()
const date = z.number().int().positive().lt(253_402_300_800).nullable()
const turn = z.object({
  role: z.enum(['self', 'simulation']),
  text: z.string().trim().min(1).max(CLONE_TEXT_LIMIT)
})
const analysis = z.object({
  modelKey: z.string().regex(/^[a-f0-9]{64}$/),
  result: z.object({
    style: z.object({
      sampleCount: count, averageLength: count, questionCount: count, shortCount: count,
      exclamationCount: count, emojiCount: count
    }),
    messageCount: count.positive(), firstTime: date, lastTime: date, memory: z.string().min(1).max(1800)
  })
})
const stored = z.object({ version: z.literal(1), analysis: analysis.optional(), turns: z.array(turn) })
type CloneState = z.infer<typeof stored>
export type SavedCloneAnalysis = z.infer<typeof analysis>
type Change = { analysis: SavedCloneAnalysis } | { append: CloneTurn[] } | { clearTurns: true }
const writes = new Map<string, Promise<boolean>>()

function canEncrypt() {
  return safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
}

function statePath(key: string) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid clone storage key')
  return join(app.getPath('userData'), 'clone-state', key + '.bin')
}

async function readState(file: string): Promise<CloneState> {
  let raw: Buffer
  try {
    raw = await readFile(file)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { version: 1, turns: [] }
    throw error
  }
  // Never treat an inaccessible or incompatible archive as a new conversation.
  return stored.parse(JSON.parse(safeStorage.decryptString(raw)))
}

export async function loadCloneState(key: string): Promise<CloneState & { warning?: string }> {
  await writes.get(key)
  try {
    if (canEncrypt()) return await readState(statePath(key))
    return { version: 1, turns: [], warning: '本机安全存储不可用，本次模拟不会保存。' }
  } catch {
    return { version: 1, turns: [], warning: '暂时无法读取模拟记录，已保留原文件。请稍后重新读取。' }
  }
}

export function updateCloneState(key: string, change: Change, isCurrent: () => boolean): Promise<boolean> {
  const next = (writes.get(key) ?? Promise.resolve(true)).then(async () => {
    try {
      if (!isCurrent() || !canEncrypt()) return false
      const file = statePath(key)
      const state = await readState(file)
      if (!isCurrent()) return false
      if ('analysis' in change) state.analysis = analysis.parse(change.analysis)
      else if ('append' in change) state.turns.push(...z.array(turn).parse(change.append))
      else state.turns = []
      await atomicFile(file, safeStorage.encryptString(JSON.stringify(state)))
      return true
    } catch {
      return false
    }
  }).finally(() => {
    if (writes.get(key) === next) writes.delete(key)
  })
  writes.set(key, next)
  return next
}
