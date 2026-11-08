module.exports = async ({ app, profile }) => {
  const fs = require('node:fs')
  const path = require('node:path')
  const crypto = require('node:crypto')
  const assert = require('node:assert/strict')
  const { Worker } = require('node:worker_threads')
  await app.whenReady()
  const report = { scope: '仅运行随包合成测试账号，不读取个人账号、获取密钥或发送网络消息', electron: process.versions.electron, node: process.versions.node, checks: [], passed: false }
  let worker
  const watchdog = setTimeout(() => { report.error = '自检超时'; finish(1) }, 45000)
  function finish(code) {
    clearTimeout(watchdog)
    fs.writeFileSync(path.join(profile, 'self-test-result.json'), JSON.stringify(report, null, 2), 'utf8')
    app.exit(code)
  }
  try {
    const resources = path.join(process.resourcesPath, 'resources')
    const account = path.join(resources, 'selftest/accountId_self_1234')
    const key = JSON.parse(fs.readFileSync(path.join(resources, 'selftest/manifest.json'), 'utf8')).key
    const canonical = path.resolve(account)
    const identity = `${process.platform === 'win32' ? canonical.toLowerCase() : canonical}\0${crypto.createHash('sha256').update(key).digest('hex')}`
    report.lastOperation = 'worker-start'
    worker = new Worker(path.join(app.getAppPath(), 'dist-electron/wcdbWorker.js'))
    worker.on('online', () => { report.workerOnline = true })
    worker.on('exit', code => { report.workerExit = code })
    let sequence = 0
    const pending = new Map()
    worker.on('message', message => {
      const request = pending.get(message.id)
      if (!request) return
      pending.delete(message.id)
      message.error ? request.reject(new Error(message.error)) : request.resolve(message.result)
    })
    worker.on('error', error => { for (const request of pending.values()) request.reject(error) })
    const call = (type, payload = {}, expectedIdentity = identity) => new Promise((resolve, reject) => { report.lastOperation = type; const id = ++sequence; pending.set(id, { resolve, reject }); worker.postMessage({ id, type, payload, expectedIdentity }) })
    const check = async (name, operation) => { await operation(); report.checks.push({ name, passed: true }) }
    await call('setPaths', { resourcesPath: resources, userDataPath: path.join(profile, 'self-test', crypto.randomUUID()) })
    await check('独立数据库连接', async () => assert.equal(await call('open', { accountDir: account, hexKey: key }), true))
    await check('后端确认为源码快照实现', async () => assert.equal((await call('getBackendStatus')).backend, 'open-snapshot'))
    await check('会话与联系人', async () => { assert.equal((await call('getSessions')).sessions.length, 2); assert.equal((await call('getContact', { username: 'friend' })).contact.remark, '演示备注') })
    await check('分片消息与64位服务器ID', async () => { const messages = (await call('getMessages', { sessionId: 'friend', limit: 10, offset: 0 })).messages; assert.equal(messages.length, 3); assert.equal(messages[2].server_id, '9007199254740999') })
    await check('本人消息与接收消息正确识别', async () => { const messages = (await call('getMessages', { sessionId: 'friend', limit: 10, offset: 0 })).messages; assert.equal(messages.find(row => row.local_id === 2).computed_is_send, 1); assert.equal(messages.find(row => row.local_id === 2).sender_username, 'accountId_self'); assert.equal(messages.find(row => row.local_id === 1).computed_is_send, 0) })
    await check('参数化查询', async () => assert.equal((await call('execQuery', { kind: 'contact', path: null, sql: 'SELECT * FROM contact WHERE username=?', params: ["friend' OR 1=1 --"] })).rows.length, 0))
    await check('拒绝任意写入和过期账号', async () => { await assert.rejects(call('execQuery', { kind: 'contact', path: null, sql: 'DELETE FROM contact' })); await assert.rejects(call('getSessions', {}, 'wrong-account')) })
    await check('完整游标分页', async () => { const { cursor } = await call('openMessageCursor', { sessionId: 'friend', batchSize: 2, ascending: true, beginTimestamp: 0, endTimestamp: 0 }); const first = await call('fetchMessageBatch', { cursor }), second = await call('fetchMessageBatch', { cursor }); assert.deepEqual([...first.rows, ...second.rows].map(row => row.local_id), [1, 2, 3]); await call('closeMessageCursor', { cursor }) })
    await check('实时监控生命周期', async () => { assert.equal((await call('setMonitor')).success, true); assert.equal((await call('getBackendStatus')).realtime, true) })
    await check('年度统计和年份读取', async () => { assert.deepEqual((await call('getAvailableYears', { sessionIds: ['friend'] })).data, [1970]); const stats = await call('getAnnualReportStats', { sessionIds: ['friend'], beginTimestamp: 0, endTimestamp: 0 }); assert.equal(stats.data.total, 3); assert.equal(stats.data.sessions.friend.sent, 1) })
    await check('媒体列表接口已接入', async () => { const result = await call('getMediaStream', { options: { limit: 10 } }); assert.equal(result.success, true); assert.equal(result.items.length, 0); assert.equal(result.hasMore, false) })
    await check('独立年度报告 Worker 完整生成', async () => {
      let annual
      try {
        const result = await new Promise((resolve, reject) => {
          annual = new Worker(path.join(app.getAppPath(), 'dist-electron/annualReportWorker.js'), { workerData: { year: 1970, dbPath: path.dirname(account), decryptKey: key, myAccountId: path.basename(account), resourcesPath: resources, userDataPath: path.join(profile, 'annual-self-test'), logEnabled: false }, env: { ...process.env, WEFLOW_WORKER: '1' } })
          annual.on('error', reject)
          annual.on('message', message => { if (message.type === 'annualReport:result') resolve(message.data); else if (message.type === 'annualReport:error') reject(Error(message.error)) })
        })
        assert.equal(result.success, true, result.error); assert.equal(result.data.totalMessages, 3)
      } finally { await annual?.terminate() }
    })
    await check('聊天分析与双人报告统计接口', async () => {
      const stats = await call('getAggregateStats', { sessionIds: ['friend'], beginTimestamp: 0, endTimestamp: 0 })
      assert.equal(stats.data.total, 3); assert.equal(stats.data.typeCounts['1'], 3); assert.equal(stats.data.sessions.friend.total, 3)
      const dual = await call('getDualReportStats', { sessionId: 'friend', beginTimestamp: 0, endTimestamp: 0 })
      assert.equal(dual.success, true); assert.equal(dual.data.counts.total, 3); assert.equal(dual.data.heatmap.flat().reduce((a,b)=>a+b,0), 3)
    })
    await check('文字时间编辑与原消息恢复', async () => {
      report.lastOperation = 'updateMessageFields'
      assert.equal((await call('updateMessageFields', { sessionId: 'friend', localId: 1, createTime: 100, changes: { content: '自检修改', createTime: 200 } })).success, true)
      report.lastOperation = 'getMutationHistory'
      assert.equal((await call('getMutationHistory')).records.length, 1)
      report.lastOperation = 'restoreMessage'
      assert.equal((await call('restoreMessage', { sessionId: 'friend', localId: 1 })).success, true)
      assert.equal((await call('getMessageById', { sessionId: 'friend', localId: 1 })).message.message_content, '第一条')
    })
    await check('足迹统计接口与消息方向', async () => {
      const result = await call('getMyFootprintStats', { options: { myAccountId: 'accountId_self', privateSessionIds: ['friend'], groupSessionIds: [] } })
      assert.equal(result.success, true); assert.equal(result.data.private_sessions[0].incoming_count, 2); assert.equal(result.data.private_sessions[0].outgoing_count, 1); assert.equal(result.data.summary.private_reply_rate, 1)
    })
    await call('close')
    await check('关闭后拒绝数据请求', async () => assert.rejects(call('getSessions')))
    report.passed = true
  } catch (error) { report.error = String(error) }
  finally { await worker?.terminate(); finish(report.passed ? 0 : 1) }
}
