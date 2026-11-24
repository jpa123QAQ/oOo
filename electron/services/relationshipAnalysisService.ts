import { createRelationshipAnalysis, RELATIONSHIP_RANGES, relationshipRangeBounds, type ConversationAnalysisMessage, type RelationshipAnalysis, type RelationshipRange } from '../../shared/relationshipAnalysis'
import { createCloneSamples, validateCloneTurns, type CloneProfile } from '../../shared/aiClone'
import { isEligiblePrivateFriendSession } from '../../src/features/relationship-achievements/loader'
import { chatService } from './chatService'
import { ConfigService } from './config'
import { insightService } from './insightService'

type Analyzer<T> = { add: (message: ConversationAnalysisMessage) => void; finish: () => T }
type Reading<T> = {
  session: string
  range: RelationshipRange
  controller: AbortController
  isCurrent: () => boolean
  result: Promise<T>
}

const relationshipReads = new Map<number, Reading<RelationshipAnalysis>>()
const cloneReads = new Map<number, Reading<ReturnType<ReturnType<typeof createCloneSamples>['finish']>>>()

function cancelRead<T>(readings: Map<number, Reading<T>>, owner: number) {
  readings.get(owner)?.controller.abort()
  readings.delete(owner)
}

export function releaseConversationAnalysis(owner: number, view?: 'relationship' | 'clone') {
  if (view !== 'clone') cancelRead(relationshipReads, owner)
  if (view !== 'relationship') cancelRead(cloneReads, owner)
}

function checkRange(input: unknown): RelationshipRange {
  if (input === undefined) return 'all'
  const range = RELATIONSHIP_RANGES.find(item => item.id === input)
  if (!range) throw new Error('请选择有效的分析时间范围')
  return range.id
}

function readConversation<T>(
  readings: Map<number, Reading<T>>,
  owner: number,
  session: unknown,
  range: RelationshipRange,
  createAnalyzer: () => Analyzer<T>,
  refresh = false
): Reading<T> {
  const current = readings.get(owner)
  if (!refresh && current?.session === session && current?.range === range && current.isCurrent()) return current
  const config = ConfigService.getInstance()
  const account = config.get('myAccountId')
  const path = config.get('dbPath')
  const key = config.get('decryptKey')
  if (!config.isUnlocked() || !path || !account || !key) throw new Error('请先连接并解锁聊天数据库')
  if (typeof session !== 'string' || session.length > 256 || session !== session.trim() ||
    !isEligiblePrivateFriendSession({ sessionId: session, selfAccountId: config.getMyAccountIdCleaned() })) {
    throw new Error('请选择与一位好友的两人私聊')
  }
  cancelRead(readings, owner)
  const controller = new AbortController()
  const isCurrent = () => !controller.signal.aborted && config.isUnlocked() &&
    config.get('myAccountId') === account && config.get('dbPath') === path && config.get('decryptKey') === key
  const verifyCurrent = () => {
    if (!isCurrent()) throw new Error('会话或账号已变化，请重新读取')
  }
  const analyzer = createAnalyzer()
  const bounds = relationshipRangeBounds(range)
  const result = chatService.scanConversationMessagesForAnalysis(session, {
    ...bounds, completeHistory: true, batchSize: 800, signal: controller.signal
  }, messages => {
    verifyCurrent()
    for (const message of messages) analyzer.add(message)
  }).then(scan => {
    verifyCurrent()
    if (!scan.success || !scan.sourceExhausted) throw new Error('聊天记录未读取完整，请重新读取')
    return analyzer.finish()
  }).catch(error => {
    if (readings.get(owner)?.controller === controller) cancelRead(readings, owner)
    throw error
  })
  const reading = { session, range, controller, isCurrent, result }
  readings.set(owner, reading)
  return reading
}

export async function loadRelationshipAnalysis(owner: number, session: unknown, range: unknown) {
  try {
    const reading = readConversation(relationshipReads, owner, session, checkRange(range), createRelationshipAnalysis, true)
    return { success: true, analysis: await reading.result, aiConfigured: insightService.hasRelationshipAdviceModel() }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '暂时无法分析这段关系' }
  }
}

export async function askRelationshipAdvice(owner: number, session: unknown, goal: unknown, approved: unknown, range: unknown) {
  if (approved !== true) return { success: false, error: '请确认允许将所选范围的文字摘录交给已配置的模型' }
  if (typeof goal !== 'string' || goal.length > 240) return { success: false, error: '想回应的重点最多 240 个字符' }
  if (!insightService.hasRelationshipAdviceModel()) return { success: false, error: '请先在设置中配置 AI 模型' }
  let reading: Reading<RelationshipAnalysis>
  let analysis: RelationshipAnalysis
  try {
    reading = readConversation(relationshipReads, owner, session, checkRange(range), createRelationshipAnalysis)
    analysis = await reading.result
    if (!reading.isCurrent()) throw new Error()
  } catch {
    return { success: false, error: '会话不可用，请重新加载关系分析' }
  }
  if (!analysis.latest.length) return { success: false, error: '所选范围内没有可分析的聊天文字' }
  try {
    const advice = await insightService.generateRelationshipAdvice(analysis, goal.trim(), reading.controller.signal)
    if (!reading.isCurrent()) return { success: false, error: '会话或时间范围已变化，请重新生成' }
    return { success: true, advice }
  } catch {
    return { success: false, error: '本次模型生成未完成，可以继续使用本地建议' }
  }
}

export async function loadCloneProfile(owner: number, session: unknown) {
  try {
    const reading = readConversation(cloneReads, owner, session, 'all', createCloneSamples, true)
    const { style, firstTime, lastTime } = await reading.result
    const profile: CloneProfile = {
      ...style,
      firstTime,
      lastTime,
      aiConfigured: insightService.hasRelationshipAdviceModel()
    }
    return { success: true, profile }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '暂时无法读取表达样本' }
  }
}

export async function requestCloneReply(owner: number, session: unknown, history: unknown, approved: unknown, trigger: unknown = 'reply') {
  if (approved !== true) return { success: false, error: '请确认允许将文字样本和模拟对话交给已配置的模型' }
  if (trigger !== 'reply' && trigger !== 'proactive') return { success: false, error: '模拟发言类型无效' }
  const turns = validateCloneTurns(history, trigger)
  if (!turns) return { success: false, error: '模拟对话内容无效' }
  if (!insightService.hasRelationshipAdviceModel()) return { success: false, error: '请先在设置中配置 AI 模型' }
  try {
    const reading = readConversation(cloneReads, owner, session, 'all', createCloneSamples)
    const { style, examples } = await reading.result
    if (!reading.isCurrent()) return { success: false, error: '会话或账号已变化，请重新选择好友' }
    if (!examples.length) return { success: false, error: '暂时没有对方的文字样本' }
    const reply = await insightService.generateCloneReply(style, examples, turns, trigger, reading.controller.signal)
    if (!reading.isCurrent()) return { success: false, error: '会话或账号已变化，请重新选择好友' }
    return { success: true, reply }
  } catch {
    return { success: false, error: '本次模拟未完成，可以重试' }
  }
}
