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

const { analyzeRelationship, defaultRelationshipTarget, relationshipRangeBounds } = load('shared/relationshipAnalysis.ts')
const { createCloneStats, validateCloneTurns, CLONE_TURN_LIMIT } = load('shared/aiClone.ts')
const { prepareCloneHistory } = load('electron/services/cloneHistory.ts')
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
  assert.equal(sample.latest[defaultRelationshipTarget(sample.latest)].text, '今天压力有点大')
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
  const accumulator = createCloneStats()
  accumulator.add(message(now - 1000, 0, '初次见面？'))
  for (let index = 0; index < 1500; index++) accumulator.add(message(now + index, 0, '历史语气示例 ' + index))
  accumulator.add(message(now + 1600, 0, '最近的表达！🙂'))
  accumulator.add(message(now + 1601, 1, '本人文字'))
  accumulator.add(message(now + 1602, 0, '<msg>不是普通文字</msg>'))
  accumulator.add(message(now + 1603, 0, '[图片]', 3))
  accumulator.add(message(0, null, '系统记录', 10000))
  const sample = accumulator.finish()
  assert.equal(sample.style.sampleCount, 1502)
  assert.equal(sample.messageCount, 1506)
  assert.equal(sample.style.questionCount, 1)
  assert.equal(sample.style.exclamationCount, 1)
  assert.equal(sample.style.emojiCount, 1)
  assert.equal(sample.firstTime, now - 1000)
  assert.equal(sample.lastTime, now + 1603)
  assert.equal(sample.examples, undefined)
})

test('the full-history model sees every record, splitting long messages and small context limits in order', async () => {
  const longText = '长记录🪟案例'.repeat(6000) + '尾部也要保留'
  const rows = [
    message(0, null, '系统记录', 10000),
    message(now, 0, '早期消息'),
    ...Array.from({length: 840}, (_, index) => message(now + index, index % 2, '历史消息 ' + index)),
    message(now + 1100, 1, longText),
    message(now + 1101, 0, '[附件] 测试文件', 49),
    message(now + 1102, 0, '新消息 13800138000'),
  ]
  const calls = []
  const progress = []
  let overflows = 0
  const result = await prepareCloneHistory({
    async scan(callback) {
      for (let offset = 0; offset < rows.length; offset += 400) await callback(rows.slice(offset, offset + 400))
    },
    async summarize(memory, entries) {
      if (Buffer.byteLength(JSON.stringify(entries)) > 9000) {
        overflows++
        throw new Error('context limit')
      }
      if (calls.length) assert.equal(memory, '风格笔记')
      calls.push(...entries)
      return '风格笔记'
    },
    classifyError: error => error.message === 'context limit' ? 'context' : 'other',
    onProgress: step => progress.push(step),
    signal: new AbortController().signal
  })
  assert.ok(overflows > 0)
  assert.deepEqual([...new Set(calls.map(item => item.number))], rows.map((_, index) => index + 1))
  assert.equal(calls[0].speaker, 'system')
  assert.equal(calls[3].speaker, 'self')
  assert.equal(calls.at(-2).type, 49)
  assert.match(calls.at(-1).text, /\[电话\]/)
  assert.doesNotMatch(JSON.stringify(calls), /13800138000/)
  const parts = calls.filter(item => item.number === rows.length - 2)
  assert.ok(parts.length > 2 && parts.slice(1).every(item => item.continuation))
  assert.equal(parts.map(item => item.text).join(''), longText)
  assert.equal(progress.at(-1).messages, rows.length)
  assert.equal(result.messageCount, rows.length)
  assert.equal(result.memory, '风格笔记')
})

test('cancelling a full-history scan prevents subsequent model submissions', async () => {
  const controller = new AbortController()
  let modelCalls = 0
  await assert.rejects(prepareCloneHistory({
    async scan(callback) {
      await callback([message(now, 0, '合成消息')])
      await callback([message(now + 1, 1, '另一条合成消息')])
    },
    async summarize() {
      modelCalls++
      controller.abort()
      return '摘要'
    },
    classifyError: () => 'other',
    onProgress: step => assert.equal(step.messages, 0, 'Cancelled batches cannot report success'),
    signal: controller.signal
  }), { name: 'AbortError' })
  assert.equal(modelCalls, 1)
})

test('relationship advice defaults to the last peer message and keeps the preceding conversation', () => {
  const analysis = analyzeRelationship([
    message(now, 0, '周六要一起去看展吗？'),
    message(now + 1, 0, '可以发我物理作业的答案文档吗？'),
    message(now + 2, 1, '我晚点看。')
  ])
  assert.equal(defaultRelationshipTarget(analysis.latest), 1)
  assert.match(analysis.latest[0].text, /周六要一起去看展/)
  assert.match(analysis.latest[1].text, /作业的答案文档/)
  assert.match(analysis.latest[2].text, /我晚点看/)
})

test('the first history batch reports activity and a timeout retries in smaller batches without dropping messages', async () => {
  const rows = Array.from({length: 18492}, (_, index) => message(now + index, index % 2, '历史内容 ' + index))
  const progress = []
  const processed = []
  let attempts = 0
  const result = await prepareCloneHistory({
    async scan(callback) {
      for (let offset = 0; offset < rows.length; offset += 400) await callback(rows.slice(offset, offset + 400))
    },
    async summarize(_memory, entries) {
      if (++attempts === 1) {
        assert.equal(entries.length, 24)
        assert.deepEqual(progress.at(-1), {phase: 'history', messages: 0, through: 24, retrying: false})
        throw new Error('timeout')
      }
      processed.push(...entries.map(entry => entry.number))
      return '测试风格摘要'
    },
    classifyError: error => error.message === 'timeout' ? 'timeout' : 'other',
    onProgress: step => progress.push(step),
    signal: new AbortController().signal
  })
  assert.deepEqual(processed, rows.map((_, index) => index + 1))
  assert.ok(progress.some(step => step.retrying && step.through === 12))
  assert.equal(result.messageCount, rows.length)
  assert.equal(progress.at(-1).messages, rows.length)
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
