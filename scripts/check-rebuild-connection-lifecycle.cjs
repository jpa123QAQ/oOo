const {test} = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const ts = require('typescript'), {transformSync} = require('esbuild')
const file = path.resolve(__dirname, '../electron/main.ts')
const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
let callback
function find(node) {
  if (ts.isCallExpression(node) && node.expression.getText(source) === 'ipcMain.handle' && node.arguments[0]?.text === 'config:set') callback = node.arguments[1].getText(source)
  ts.forEachChild(node, find)
}
find(source); assert.ok(callback)
function fixture() {
  const values = {dbPath: 'C:/synthetic/database', decryptKey: 'synthetic-key', myAccountId: 'synthetic-account'}, calls = []
  const log = name => (...args) => { calls.push([name, ...args]) }
  const context = {
    databaseRestoreDepth: 0, configService: {get: key => values[key], set(key, value) { values[key] = String(value).trim() }},
    Object, console, applyLaunchAtStartupPreference: log('startup'), applyAutoUpdateChannel: log('updates'),
    messagePushService: {handleConfigChanged: log('push')}, insightService: {handleConfigChanged: log('insight')}, groupSummaryService: {handleConfigChanged: log('summary')},
    wechatSender: {close: log('sender-close')}, snsService: {clearMemoryCache: log('sns-memory'), clearDatabaseDerivedCache: log('sns-database')},
    analyticsService: {clearCache: async () => log('analytics')()}, chatService: {close: log('chat-close')}, wcdbService: {close: async () => log('wcdb-close')()},
    BrowserWindow: {getAllWindows: () => [{isDestroyed: () => false, webContents: {send: log('broadcast')}}]}
  }
  vm.runInNewContext(transformSync('globalThis.handler = ' + callback, {loader: 'ts', target: 'node22'}).code, context)
  return {context, values, calls, save: (key, value) => context.handler({}, key, value)}
}
test('saving unchanged or normalized connection values keeps the database and sender connected without broadcasts', async () => {
  const t = fixture()
  for (const key of ['dbPath', 'decryptKey', 'myAccountId']) { await t.save(key, t.values[key]); await t.save(key, '  ' + t.values[key] + '  ') }
  assert.deepEqual(t.calls, [])
})
test('a changed account configuration closes old connections before broadcasting the change', async () => {
  const t = fixture(); await t.save('myAccountId', 'another-account')
  const names = t.calls.map(([name]) => name)
  assert.ok(names.indexOf('sender-close') >= 0); assert.ok(names.indexOf('chat-close') >= 0)
  assert.ok(names.indexOf('wcdb-close') < names.indexOf('broadcast'))
  assert.equal(t.values.myAccountId, 'another-account')
})
test('database restore still prevents changing connection settings', async () => {
  const t = fixture(); t.context.databaseRestoreDepth = 1
  await assert.rejects(t.save('myAccountId', 'another-account'), /数据库恢复期间/)
  assert.equal(t.values.myAccountId, 'synthetic-account'); assert.deepEqual(t.calls, [])
})
