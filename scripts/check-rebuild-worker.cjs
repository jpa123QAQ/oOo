const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const crypto = require('node:crypto')
const { Worker } = require('node:worker_threads')
const { build } = require('esbuild')
test('worker fallback, queue and account identity guard work together', { timeout: 20000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-worker-'))
  const account = path.resolve(__dirname, 'fixtures/sqlcipher/accountId_self_1234')
  const key = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/sqlcipher/manifest.json'), 'utf8')).key
  const identify = account => `${process.platform === 'win32' ? account.toLowerCase() : account}\0${crypto.createHash('sha256').update(key).digest('hex')}`
  const output = path.join(directory, 'worker.cjs')
  const fake = `export class WcdbCore { setPaths(){} setLibPath(){} setLogEnabled(){} async open(){return false} async testConnection(){return {success:false,error:'fixture native unavailable'}} getLastInitError(){return 'fixture native unavailable'} close(){} isConnected(){return false} }`
  await build({ entryPoints: [path.resolve(__dirname, '../electron/wcdbWorker.ts')], bundle: true, platform: 'node', format: 'cjs', outfile: output, plugins: [{ name: 'fake-native-only', setup(build) { build.onLoad({ filter: /[\\/]wcdbCore\.ts$/ }, () => ({ contents: fake, loader: 'js' })) } }] })
  const worker = new Worker(output)
  const pending = new Map()
  let sequence = 0, identity = null
  worker.on('message', message => {
    const request = pending.get(message.id)
    if (!request) return
    pending.delete(message.id)
    message.error ? request.reject(new Error(message.error)) : request.resolve(message.result)
  })
  worker.on('error', error => { for (const request of pending.values()) request.reject(error); pending.clear() })
  const call = (type, payload = {}, expectedIdentity = identity) => new Promise((resolve, reject) => { const id = ++sequence; pending.set(id, { resolve, reject }); worker.postMessage({ id, type, payload, expectedIdentity }) })
  try {
    await call('setPaths', { resourcesPath: directory, userDataPath: path.join(directory, 'profile') })
    assert.equal(await call('open', { accountDir: account, hexKey: key }), true)
    identity = identify(account)
    assert.equal((await call('getBackendStatus')).backend, 'open-snapshot')
    assert.equal((await call('getMessages', { sessionId: 'friend', limit: 10, offset: 0 })).messages.length, 3)
    const second = path.join(directory, 'second-account')
    fs.cpSync(account, second, { recursive: true })
    const firstIdentity = identity
    assert.equal(await call('open', { accountDir: second, hexKey: key }), true)
    identity = identify(second)
    await assert.rejects(call('updateMessage', { sessionId: 'friend', localId: 1, createTime: 100, newContent: '过期写入' }, firstIdentity), /过期数据库请求/)
    await assert.rejects(call('getMessages', { sessionId: 'friend', limit: 10, offset: 0 }, firstIdentity), /过期数据库请求/)
    assert.equal((await call('getMessageById', { sessionId: 'friend', localId: 1 })).message.message_content, '第一条')
    assert.equal((await call('updateMessageFields', { sessionId: 'friend', localId: 1, createTime: 100, changes: { content: '队列测试', createTime: 200 } })).success, true)
    assert.equal((await call('getMutationHistory')).records.length, 1)
    assert.equal((await call('restoreMessage', { sessionId: 'friend', localId: 1 })).success, true)
    assert.equal((await call('getMessageById', { sessionId: 'friend', localId: 1 })).message.message_content, '第一条')
    await call('close')
    await assert.rejects(call('getSessions'), /连接已关闭/)
  } finally { await worker.terminate(); fs.rmSync(directory, { recursive: true, force: true }) }
})
