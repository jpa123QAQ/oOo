// User-authorized real account connection test via the packaged renderer IPC.
// Never records key values, account paths, names, contacts or message contents.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron')
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
  const report = { scope: '当前登录微信的只读连接检查；密钥由本机安全存储保存，无消息发送', passed: false, checks: [] }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const deadline = Date.now() + 165000
  const until = async fn => { while (Date.now() < deadline) { const value = await fn(); if (value) return value; await pause(300) }; throw Error('连接检查超时') }
  try {
    await app.whenReady()
    const win = await until(() => BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/dist/index.html')))
    const js = code => win.webContents.executeJavaScript(code)
    await until(async () => js('Boolean(window.electronAPI?.key?.autoGetDbKey)'))
    const result = await js(`(async()=>{
      const api=window.electronAPI, result=await api.key.autoGetDbKey();
      if(!result.success) return {success:false,error:result.error};
      if(!result.dbPath||!result.accountId||!result.key) return {success:false,error:'自动获取未返回完整连接信息'};
      const test=await api.wcdb.testConnection(result.dbPath,result.key,result.accountId);
      if(!test.success) return {success:false,error:test.error};
      for(const [name,value] of Object.entries({dbPath:result.dbPath,myAccountId:result.accountId,decryptKey:result.key,onboardingDone:true,agreementAccepted:true})) await api.config.set(name,value);
      const connected=await api.chat.connect();
      if(!connected.success) return {success:false,error:connected.error};
      const sessions=await api.chat.getSessions();
      return {success:sessions.success,sessionCount:sessions.sessions?.length||0,warning:result.warning||'',keySaved:true};
    })()`)
    assert.equal(result.success, true, result.error || '打包连接失败')
    report.checks.push({ name: '打包程序自动获取已登录微信密钥', passed: true }, { name: '数据库连接测试 IPC', passed: true }, { name: '保存配置后正式建立聊天连接并读取会话', passed: true })
    report.warning = result.warning
    report.passed = true
    // Return to Settings so the user can review the connection locally.
    await js("location.hash='/settings'")
  } catch (error) { report.error = String(error).replace(/\b[a-f0-9]{32,}\b/gi, '[已隐藏]').slice(0, 600) }
  finally { fs.writeFileSync(path.join(profile, 'connection-test-result.json'), JSON.stringify(report, null, 2)); app.exit(report.passed ? 0 : 1) }
}
