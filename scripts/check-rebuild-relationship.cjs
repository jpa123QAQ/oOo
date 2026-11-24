const assert = require('node:assert/strict')
const { test } = require('node:test')
const { buildSync } = require('esbuild')
const Module = require('node:module')
const path = require('node:path')

function load(relativePath) {
  const entry = path.resolve(__dirname, '..', relativePath)
  const loaded = new Module(entry, module)
  loaded.filename = entry
  loaded.paths = module.paths
  loaded._compile(buildSync({entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false}).outputFiles[0].text, entry)
  return loaded.exports
}

const { analyzeRelationship, relationshipRangeBounds } = load('shared/relationshipAnalysis.ts')
const { createCloneSamples, validateCloneTurns, CLONE_TURN_LIMIT } = load('shared/aiClone.ts')
const { compareChatSessions } = load('shared/chatSessionOrder.ts')
const { userErrorMessage } = load('src/utils/errorReference.ts')
const now = 1_783_000_000
const message = (time, isSend, parsedContent, localType = 1) => ({createTime: time, isSend, parsedContent, localType})

test('interaction uses actual directions and normalized times, excluding notices and unknown messages', () => {
  const sample = analyzeRelationship([
    message(now + 90_000, 0, '今天压力有点大'),
    message(now + 20, 1, '明白'),
    message(now, 0, '上午好'),
    message(now + 45, null, '旧记录'),
    message(now + 40, 1, '系统通知', 10000),
    message((now + 50) * 1000, 0, '一会儿聊吗？'),
    message(now + 60, 1, '可以'),
  ])
  assert.deepEqual(sample.messages, {self: 2, peer: 3})
  assert.deepEqual(sample.openers, {self: 0, peer: 1})
  assert.equal(sample.firstTime, now)
  assert.equal(sample.replyTimes.self.medianSeconds, 15)
  assert.equal(sample.replyTimes.peer.medianSeconds, null)
  assert.equal(sample.latest.length, 5)
  assert.equal(sample.replies[0].label, '先听一听')
})

test('style simulation accepts bounded dialogue and supports a proactive opening', () => {
  const request = [{role: 'self', text: ' 合成输入 '}, {role: 'simulation', text: '测试回应'}, {role: 'self', text: '继续聊聊'}]
  assert.equal(validateCloneTurns(request)[0].text, '合成输入')
  assert.equal(validateCloneTurns(request.slice(0, -1)), null)
  assert.deepEqual(validateCloneTurns([], 'proactive'), [])
  assert.deepEqual(validateCloneTurns(request.slice(0, -1), 'proactive'), request.slice(0, -1).map(turn => ({ ...turn, text: turn.text.trim() })))
  assert.equal(validateCloneTurns([{role: 'system', text: 'invalid role'}]), null)
  assert.equal(validateCloneTurns([{role: 'self', text: 'a'.repeat(601)}]), null)
  assert.equal(validateCloneTurns(Array.from({length: CLONE_TURN_LIMIT + 2}, (_, index) => request[index % 2])), null)
})

test('the clone counts early and recent peer messages across the full timeline', () => {
  const accumulator = createCloneSamples()
  accumulator.add(message(now - 1000, 0, '初次见面？'))
  for (let index = 0; index < 1500; index++) accumulator.add(message(now + index, 0, '历史语气示例 ' + index))
  accumulator.add(message(now + 1600, 0, '最近的表达！🙂'))
  accumulator.add(message(now + 1601, 1, '本人文字'))
  accumulator.add(message(now + 1602, 0, '<msg>不是普通文字</msg>'))
  const sample = accumulator.finish()
  assert.equal(sample.style.sampleCount, 1502)
  assert.equal(sample.style.questionCount, 1)
  assert.equal(sample.style.exclamationCount, 1)
  assert.equal(sample.style.emojiCount, 1)
  assert.equal(sample.firstTime, now - 1000)
  assert.equal(sample.lastTime, now + 1600)
  assert.ok(sample.examples.length <= 16)
  assert.equal(sample.examples[0], '初次见面？')
  assert.equal(sample.examples.at(-1), '最近的表达！🙂')
  assert.ok(sample.examples.some(text => /历史语气示例 [5-9][0-9]{2}$/.test(text)))
})

test('the most recent week starts at midnight six days ago', () => {
  const today = new Date(2026, 0, 4, 12, 30)
  assert.deepEqual(relationshipRangeBounds('all', today), { beginTimestamp: 0, endTimestamp: 0 })
  const week = relationshipRangeBounds('week', today)
  assert.equal(week.beginTimestamp, +new Date(2025, 11, 29) / 1000)
  assert.equal(week.endTimestamp, +today / 1000)
})

test('pinned sessions precede recent regular sessions and each section sorts by message time', () => {
  const sessions = [
    { id: 'recent', lastTimestamp: now + 800 },
    { id: 'old pin', isPinned: true, lastTimestamp: now - 800 },
    { id: 'recent pin', isPinned: true, lastTimestamp: (now - 600) * 1000 },
    { id: 'old', sortTimestamp: now + 900, lastTimestamp: now - 900 },
  ]
  assert.deepEqual(sessions.sort(compareChatSessions).map(session => session.id), ['recent pin', 'old pin', 'recent', 'old'])
})

test('repeated transport prefixes are removed without dropping the underlying error', () => {
  assert.equal(userErrorMessage('Error: Error: 本地副本暂时无法保存'), '本地副本暂时无法保存')
  assert.equal(userErrorMessage(new Error('Error: 数据目录不可用 (-302)')), '数据目录不可用 (-302)')
})
