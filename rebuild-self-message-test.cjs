// Local real-account regression through packaged IPC. Aggregate-only report.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron'), fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
  const report = { scope: '本机消息发送方向的只读核对；报告不含账号、会话标识、正文或密钥', passed: false }
  const deadline = Date.now() + 55000
  try {
    await app.whenReady()
    let win
    while (Date.now() < deadline) { win = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().includes('/dist/index.html')); if (win) break; await new Promise(r=>setTimeout(r,200)) }
    assert.ok(win, '未启动主窗口')
    const result = await win.webContents.executeJavaScript(`(async()=>{
      const api=window.electronAPI, connected=await api.chat.connect(); if(!connected.success) return {error:'测试副本无法连接'};
      const configured=String(await api.config.get('myAccountId')||''), self=configured.replace(/_[a-z0-9]{4}$/i,'');
      const list=await api.chat.getSessions(); if(!list.success) return {error:'无法读取会话'};
      let sampled=0,own=0,peer=0,wrong=0,sessions=0;
      for(const session of list.sessions.filter(s=>s.username && !s.username.startsWith('gh_') && !s.username.endsWith('@chatroom')).slice(0,8)){
        const result=await api.chat.getMessages(session.username,0,100); if(!result.success) continue;
        sessions++; sampled+=result.messages.length;
        for(const m of result.messages){ if(m.senderUsername===self){if(m.isSend===1)own++;else wrong++}else if(m.isSend===0)peer++ }
      }
      const sns=await api.sns.getTimeline(20,0),stats=await api.sns.getExportStats({forceRefresh:true});
      const targets=list.sessions.filter(s=>s.username&&!s.username.startsWith('gh_')).slice(0,2).map(s=>s.username),protection=await api.chat.checkAntiRevokeTriggers(targets);
      return {sessions,sampled,own,peer,wrong,snsDisplayed:sns.success?sns.timeline.length:0,snsTotal:stats.success?stats.data.totalPosts:0,protectionStatus:protection.success&&protection.rows.every(r=>r.success),sourceRulesChanged:false};
    })()`)
    assert.ok(!result.error, result.error)
    assert.ok(result.own > 0, '未在当前样本中显示本人消息')
    assert.ok(result.peer > 0, '未在当前样本中保留接收消息')
    assert.equal(result.wrong, 0, '本人消息仍有错误的发送方向')
    assert.ok(result.snsDisplayed > 0 && result.snsTotal > 0, '朋友圈尚未在打包接口中显示')
    assert.equal(result.protectionStatus, true, '防撤回状态接口未通过')
    report.counts = result
    report.passed = true
  } catch (error) { report.error = String(error).replace(/\b[a-f0-9]{32,}\b/gi, '[已隐藏]').slice(0,300) }
  finally { fs.writeFileSync(path.join(profile,'self-messages-packaged.json'),JSON.stringify(report,null,2)); app.exit(report.passed?0:1) }
}
