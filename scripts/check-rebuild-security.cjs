const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const Module = require('node:module')
const { buildSync } = require('esbuild')
const filename = path.resolve(__dirname, '../electron/utils/rebuildSecurity.ts')
const compiled = buildSync({ entryPoints: [filename], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text
const loaded = new Module(filename, module)
loaded.filename = filename; loaded.paths = module.paths; loaded._compile(compiled, filename)
const { isTrustedRendererUrl, redactDiagnostic, allowLocalApiRequest } = loaded.exports
test('only the actual packaged renderer may invoke IPC', () => {
  const entry = path.resolve(__dirname, '../dist/index.html')
  assert.equal(isTrustedRendererUrl(pathToFileURL(entry).href + '#/chat', [entry]), true)
  assert.equal(isTrustedRendererUrl(pathToFileURL(path.resolve(__dirname, '../../untrusted/dist/index.html')).href, [entry]), false)
  assert.equal(isTrustedRendererUrl('https://untrusted.example/dist/index.html', [entry]), false)
  assert.equal(isTrustedRendererUrl('file://remote-host/share/dist/index.html', [entry]), false)
})
test('development renderer requires its explicit origin and entry path', () => {
  assert.equal(isTrustedRendererUrl('http://localhost:3000/#/chat', [], 'http://localhost:3000'), true)
  assert.equal(isTrustedRendererUrl('http://localhost:3000/notification.html#/notification-window', [], 'http://localhost:3000'), true)
  assert.equal(isTrustedRendererUrl('http://localhost:3000/untrusted.html', [], 'http://localhost:3000'), false)
  assert.equal(isTrustedRendererUrl('http://localhost:3001/', [], 'http://localhost:3000'), false)
})

test('the application trusts only its exact notification entry while rejecting remote and sibling files', () => {
  const fs = require('node:fs'), vm = require('node:vm'), ts = require('typescript'), {transformSync} = require('esbuild')
  const file = path.resolve(__dirname, '../electron/main.ts')
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  let initializer
  const find = node => { if (ts.isVariableDeclaration(node) && node.name.getText(source) === 'isAllowedRendererNavigation') initializer = node.initializer.getText(source); ts.forEachChild(node, find) }
  find(source); assert.ok(initializer)
  const directory = path.resolve(__dirname, '../dist-electron')
  const context = {join: path.join, __dirname: directory, isTrustedRendererUrl, process: {env: {}}}
  vm.runInNewContext(transformSync('globalThis.allow = ' + initializer, {loader: 'ts'}).code, context)
  const entry = path.resolve(directory, '../dist/notification.html')
  assert.equal(context.allow(pathToFileURL(entry).href + '#/notification-window'), true)
  assert.equal(context.allow(pathToFileURL(path.resolve(directory, '../../untrusted/notification.html')).href), false)
  assert.equal(context.allow('https://untrusted.example/notification.html'), false)
  assert.equal(context.allow('file://remote-host/share/notification.html'), false)
})
test('diagnostics redact credentials including strings, nested values and cycles', () => {
  const value = { decryptKey: 'secret', apiToken: 'secret', progress: 'AES=' + 'ab'.repeat(32), authorization: 'Bearer SECRET', hasKey: true }
  value.circular = value
  const redacted = JSON.stringify(redactDiagnostic(value))
  assert.equal(redacted.includes('secret'), false)
  assert.equal(redacted.includes('SECRET'), false)
  assert.equal(redacted.includes('ab'.repeat(32)), false)
  assert.equal(redactDiagnostic(value).hasKey, true)
})
test('local API rejects DNS rebinding hosts, remote origins and host confusion', () => {
  assert.equal(allowLocalApiRequest('127.0.0.1:5031', '', '127.0.0.1', 5031), true)
  assert.equal(allowLocalApiRequest('localhost:5031', 'http://localhost:3000', '127.0.0.1', 5031), true)
  for (const host of ['untrusted.example:5031', 'localhost.untrusted.example:5031', '127.0.0.1:5032', 'untrusted.example@127.0.0.1:5031', '']) assert.equal(allowLocalApiRequest(host, '', '127.0.0.1', 5031), false)
  for (const origin of ['https://untrusted.example', 'null', 'http://localhost.untrusted.example']) assert.equal(allowLocalApiRequest('localhost:5031', origin, '127.0.0.1', 5031), false)
})
test('explicit LAN binding permits numeric clients but not arbitrary DNS hosts', () => {
  assert.equal(allowLocalApiRequest('192.168.1.2:5031', '', '0.0.0.0', 5031), true)
  assert.equal(allowLocalApiRequest('untrusted.example:5031', '', '0.0.0.0', 5031), false)
})

test('the desktop build does not expose the legacy device telemetry API', () => {
  const fs = require('node:fs')
  for (const relative of ['src/App.tsx', 'electron/main.ts', 'electron/preload.ts', 'electron/wcdbWorker.ts', 'electron/services/wcdbCore.ts', 'rebuild-bootstrap.cjs']) {
    const source = fs.readFileSync(path.resolve(__dirname, '..', relative), 'utf8')
    assert.doesNotMatch(source, /cloud:(?:init|recordPage|getLogs)|wcdb_cloud_report|WEFLOW_USAGE_REPORT|--rebuild-native-probe/)
  }
})
