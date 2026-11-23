import { analyzeRelationship, RELATIONSHIP_SAMPLE_LIMIT } from '../../shared/relationshipAnalysis'
import { validateCloneTurns, type CloneProfile } from '../../shared/aiClone'
import { isEligiblePrivateFriendSession } from '../../src/features/relationship-achievements/loader'
import { chatService } from './chatService'
import { ConfigService } from './config'
import { insightService } from './insightService'

async function readRelationshipSample(session: unknown) {
  const config = ConfigService.getInstance()
  const account = config.get('myAccountId')
  const path = config.get('dbPath')
  const key = config.get('decryptKey')
  if (!config.isUnlocked() || !path || !account || !key) throw new Error('请先连接并解锁聊天数据库')
  if (typeof session !== 'string' || session.length > 256 || session !== session.trim() ||
    !isEligiblePrivateFriendSession({ sessionId: session, selfAccountId: config.getMyAccountIdCleaned() })) {
    throw new Error('请选择与一位好友的两人私聊')
  }
  const isCurrent = () => config.isUnlocked() &&
    config.get('myAccountId') === account && config.get('dbPath') === path && config.get('decryptKey') === key
  const result = await chatService.getLiveMessages(session, RELATIONSHIP_SAMPLE_LIMIT)
  if (!isCurrent()) throw new Error('账号已切换，请重新选择会话')
  if (!result.success || !result.messages) throw new Error('暂时无法读取这段聊天记录')
  return { messages: result.messages, isCurrent }
}

export async function loadRelationshipAnalysis(session: unknown) {
  try {
    const { messages } = await readRelationshipSample(session)
    return { success: true, analysis: analyzeRelationship(messages), aiConfigured: insightService.hasRelationshipAdviceModel() }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '暂时无法分析这段关系' }
  }
}

export async function askRelationshipAdvice(session: unknown, goal: unknown, approved: unknown) {
  if (approved !== true) return { success: false, error: '请确认允许将近期文字摘录交给已配置的模型' }
  if (typeof goal !== 'string' || goal.length > 240) return { success: false, error: '想回应的重点最多 240 个字符' }
  if (!insightService.hasRelationshipAdviceModel()) return { success: false, error: '请先在设置中配置 AI 模型' }
  const sample = await readRelationshipSample(session).catch(() => undefined)
  if (!sample || !sample.isCurrent()) return { success: false, error: '会话不可用，请重新加载关系分析' }
  const analysis = analyzeRelationship(sample.messages)
  if (!analysis.latest.length) return { success: false, error: '目前没有可分析的聊天文字' }
  try {
    const advice = await insightService.generateRelationshipAdvice(analysis, goal.trim())
    if (!sample.isCurrent()) return { success: false, error: '账号已切换，请重新选择会话' }
    return { success: true, advice }
  } catch {
    return { success: false, error: '本次模型生成未完成，可以继续使用本地建议' }
  }
}

async function readCloneSample(session: unknown) {
  const { messages, isCurrent } = await readRelationshipSample(session)
  const samples = analyzeRelationship(messages.filter(message => message.isSend === 0)).latest.map(turn => turn.text)
  return { samples, isCurrent }
}

export async function loadCloneProfile(session: unknown) {
  try {
    const { samples } = await readCloneSample(session)
    const profile: CloneProfile = {
      sampleCount: samples.length,
      averageLength: samples.length ? Math.round(samples.reduce((sum, text) => sum + Array.from(text).length, 0) / samples.length) : 0,
      questionCount: samples.filter(text => /[?？]/.test(text)).length,
      aiConfigured: insightService.hasRelationshipAdviceModel()
    }
    return { success: true, profile }
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : '暂时无法读取表达样本' }
  }
}

export async function requestCloneReply(session: unknown, history: unknown, approved: unknown, trigger: unknown = 'reply') {
  if (approved !== true) return { success: false, error: '请确认允许将文字样本和模拟对话交给已配置的模型' }
  if (trigger !== 'reply' && trigger !== 'proactive') return { success: false, error: '模拟发言类型无效' }
  const turns = validateCloneTurns(history, trigger)
  if (!turns) return { success: false, error: '模拟对话内容无效' }
  if (!insightService.hasRelationshipAdviceModel()) return { success: false, error: '请先在设置中配置 AI 模型' }
  const sample = await readCloneSample(session).catch(() => undefined)
  if (!sample || !sample.isCurrent()) return { success: false, error: '会话不可用，请重新选择好友' }
  if (!sample.samples.length) return { success: false, error: '暂时没有对方的文字样本' }
  try {
    const reply = await insightService.generateCloneReply(sample.samples, turns, trigger)
    if (!sample.isCurrent()) return { success: false, error: '账号已切换，请重新选择好友' }
    return { success: true, reply }
  } catch {
    return { success: false, error: '本次模拟未完成，可以重试' }
  }
}
