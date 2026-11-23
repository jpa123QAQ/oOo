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

const { analyzeRelationship } = load('shared/relationshipAnalysis.ts')
const { validateCloneTurns, CLONE_TURN_LIMIT } = load('shared/aiClone.ts')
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
