const { test } = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const Module = require('node:module')
const { buildSync } = require('esbuild')

function load(relative) {
  const file = path.resolve(__dirname, '..', relative), loaded = new Module(file, module)
  loaded.filename = file; loaded.paths = module.paths
  loaded._compile(buildSync({entryPoints: [file], bundle: true, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', write: false}).outputFiles[0].text, file)
  return loaded.exports
}

const { useChatStore } = load('src/stores/chatStore.ts')
const session = (id, extra = {}) => ({username: `synthetic-${id}`, type: 1, summary: '合成预览', unreadCount: 0, lastTimestamp: 100, sortTimestamp: 100, lastMsgType: 1, ...extra})

test('unchanged refreshes of 5000 sessions retain all rows and notify no subscribers', () => {
  useChatStore.getState().reset()
  const rows = Array.from({length: 5000}, (_, i) => session(i))
  useChatStore.getState().setSessions(rows)
  const before = useChatStore.getState(), original = before.sessions
  let notifications = 0
  const remove = useChatStore.subscribe(() => { notifications++ })
  for (let i = 0; i < 10; i++) useChatStore.getState().setSessions(rows.map(row => ({...row})))
  assert.equal(useChatStore.getState(), before)
  assert.equal(useChatStore.getState().sessions, original)
  assert.equal(notifications, 0)
  remove()
})

test('an unread update replaces only its row and preserves incoming sort order', () => {
  useChatStore.getState().reset()
  useChatStore.getState().setSessions(Array.from({length: 5000}, (_, i) => session(i)))
  const before = useChatStore.getState().sessions
  const changed = {...before[4999], unreadCount: 3, summary: '新的合成消息', lastTimestamp: 200}
  useChatStore.getState().setSessions([changed, ...before.slice(0, -1).map(row => ({...row}))])
  const after = useChatStore.getState().sessions
  assert.equal(after[0], changed)
  assert.equal(after[0].unreadCount, 3)
  assert.ok(after.slice(1).every((row, i) => row === before[i]))
})

test('removed metadata, muted/folded state and removed sessions remain observable', () => {
  useChatStore.getState().reset()
  useChatStore.getState().setSessions([session(0, {avatarUrl: 'old', isMuted: false}), session(1)])
  useChatStore.getState().setSessions([session(0, {isMuted: true, isFolded: true})])
  const rows = useChatStore.getState().sessions
  assert.equal(rows.length, 1)
  assert.equal(rows[0].avatarUrl, undefined)
  assert.equal(rows[0].isMuted, true)
  assert.equal(rows[0].isFolded, true)
})

test('session comparison preserves reordered keys, undefined fields, scalar edge cases and future metadata', () => {
  const {reconcileLiveSessions} = load('src/utils/liveSessions.ts')
  const current = [session(0, {obsolete: undefined, futureScalar: NaN})]
  const reordered = Object.fromEntries(Object.entries(current[0]).reverse())
  assert.equal(reconcileLiveSessions(current, [reordered]), current)
  delete reordered.obsolete
  reordered.anotherUndefinedField = undefined
  assert.equal(reconcileLiveSessions(current, [reordered]), current)
  assert.notEqual(reconcileLiveSessions(current, [{...reordered, futureScalar: 'new metadata'}]), current)
  assert.notEqual(reconcileLiveSessions([session(0, {lastTimestamp: -0})], [session(0, {lastTimestamp: 0})])[0].lastTimestamp, -0)
})

test('release notes cannot render scripts, event handlers, frames or tracking images', () => {
  const {renderToStaticMarkup} = require('react-dom/server'), {createElement} = require('react')
  const Notes = load('src/components/SafeReleaseNotes.tsx').default
  const text = '# 修复记录\n\n**保留正常排版**\n\n<img src="https://tracker.invalid/a" onerror="alert(1)">\n\n<script>alert(1)</script>\n\n<iframe src="https://tracker.invalid"></iframe>\n\n![tracking](https://tracker.invalid/pixel)'
  const output = renderToStaticMarkup(createElement(Notes, {text}))
  assert.match(output, /<h1>修复记录<\/h1>/)
  assert.match(output, /<strong>保留正常排版<\/strong>/)
  assert.doesNotMatch(output, /<(script|iframe|img)\b|onerror|tracker\.invalid|alert\(/i)
})

test('release note links reject executable and local protocols while keeping normal links', () => {
  const {renderToStaticMarkup} = require('react-dom/server'), {createElement} = require('react')
  const Notes = load('src/components/SafeReleaseNotes.tsx').default
  const output = renderToStaticMarkup(createElement(Notes, {text: '[正常](https://example.com/releases) [执行](javascript:alert%281%29) [本机](file:///C:/secret.txt) [脚本](data:text/html;base64,abc)'}))
  assert.match(output, /href="https:\/\/example\.com\/releases"/)
  assert.doesNotMatch(output, /href="(?:javascript:|file:|data:)/i)
})
