// Isolated packaged IPC and renderer acceptance; never opens the real account.
module.exports=async({app,profile})=>{
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
 const report={passed:false,syntheticAccountOnly:true,realMessagesSent:0,checks:[]};let win
 const wait=ms=>new Promise(r=>setTimeout(r,ms))
 const until=async fn=>{const end=Date.now()+30000;while(Date.now()<end){if(await fn())return;await wait(100)}throw Error('Group renderer timeout: '+report.stage)}
 try{
  assert.equal(process.env.WEFLOW_SYNTHETIC_TEST,'1');await app.whenReady()
  const write=require('./rebuild-synthetic-writer.cjs')
  const field=(n,text)=>{const data=Buffer.from(text);return Buffer.concat([Buffer.from([n*8+2,data.length]),data])}
  const member=(id,nick)=>field(1,Buffer.concat([field(1,id),field(2,nick)]))
  const blob=Buffer.concat([member('friend','群内合成昵称'),member('accountId_self','合成本人')])
  const writeContacts = sql => write(profile, 'contact/contact.db', sql)
  const secondBlob = member('accountId_self', '另一组合成昵称')
  writeContacts(`
    ALTER TABLE contact ADD COLUMN id INTEGER;
    UPDATE contact SET id=CASE username WHEN 'friend' THEN 1 ELSE 2 END;
    CREATE TABLE chat_room(id INTEGER,username TEXT,owner TEXT,ext_buffer BLOB);
    INSERT INTO chat_room VALUES(3,'synthetic@chatroom','friend',X'${blob.toString('hex')}'),
      (4,'group@chatroom','accountId_self',X'${secondBlob.toString('hex')}');
    CREATE TABLE chatroom_member(room_id INTEGER,member_id INTEGER);
    INSERT INTO chatroom_member VALUES(3,1),(3,2),(4,2);
  `)
  write(profile,'session/session.db',"UPDATE SessionTable SET username='synthetic@chatroom' WHERE username='friend'")
  win=new BrowserWindow({show:false,width:1400,height:900,webPreferences:{offscreen:true,preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}})
  const js=code=>win.webContents.executeJavaScript(code)
  const panel = '.group-members-panel'
  const select = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const textIn = (selector, expected) => js(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(expected)})`)
  const capture = async (name) => {
    await wait(420)
    fs.writeFileSync(path.join(profile, name), (await win.webContents.capturePage()).toPNG())
  }
  const openMembers = async (session) => {
    const row = `[data-session-id="${session}"]`
    await until(() => js(`Boolean(document.querySelector(${JSON.stringify(row)}))`))
    await select(row)
    await until(() => js("Boolean(document.querySelector('.group-members-btn')) && !document.querySelector('.loading-messages.loading-overlay')"))
    await select('.group-members-btn')
  }
  await win.loadFile(path.join(app.getAppPath(),'dist/index.html'))
  await until(()=>js('Boolean(window.electronAPI && document.querySelector(".sidebar"))'))
  const data=await js(`(async()=>{const api=window.electronAPI;const connected=await api.chat.connect();if(!connected.success)return {connected:false};const group=await api.groupAnalytics.getGroupMembersPanelData('synthetic@chatroom',{includeMessageCounts:false,forceRefresh:true});return {connected:true,success:group.success,error:group.error,members:group.data}})()`)
  assert.equal(data.connected,true);assert.equal(data.success,true,data.error)
  assert.equal(data.members.length,2);assert.ok(data.members.some(m=>m.groupNickname==='群内合成昵称'));assert.ok(data.members.some(m=>m.username==='accountId_self'));assert.ok(data.members.some(m=>m.isOwner))
  report.checks.push('打包后的群成员面板接口返回两位成员、群昵称、本人和群主')
  const groups=await js("window.electronAPI.groupAnalytics.getGroupChats()")
  assert.equal(groups.success,true,groups.error);assert.equal(groups.data[0].memberCount,2);assert.equal(groups.data[0].memberCountKnown,true)
  report.checks.push('打包后的群聊分析列表返回准确人数')
  report.stage='group analytics count';await js("location.hash='/analytics/group'")
  await until(()=>js("Boolean(document.querySelector('.group-item')) && document.querySelector('.group-item').textContent.includes('2 位成员')"))
  await capture('group-count.png')
  report.stage='chat member panel';await js("location.hash='/chat'")
  await openMembers('synthetic@chatroom')
  await until(() => textIn(panel, '共 2 人'))
  assert.equal(await js("document.querySelectorAll('.group-members-panel .group-member-item').length"), 2)
  assert.equal(await textIn(panel, '尚未实现'), false)
  await capture('group-members.png')
  report.checks.push('实际页面显示2位成员，聊天侧栏显示共2人且不再出现未实现报错')
  report.stage = 'member search'
  await js(`(() => {
    const search = document.querySelector('.group-members-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(search, '群内合成昵称');
    search.dispatchEvent(new Event('input', {bubbles:true}));
  })()`)
  await until(() => js("document.querySelectorAll('.group-members-panel .group-member-item').length === 1"))
  assert.equal(await textIn(panel, '共 2 人'), true)
  assert.equal(await textIn(panel, '群内合成昵称'), true)
  report.checks.push('可按群昵称搜索，搜索结果数量不改变群总人数')
  report.stage = 'switch groups'
  await openMembers('group@chatroom')
  await until(() => textIn(panel, '另一组合成昵称'))
  assert.equal(await textIn(panel, '共 1 人'), true)
  assert.equal(await textIn(panel, '群内合成昵称'), false)
  report.checks.push('切换群聊后成员和群昵称随当前群切换')
  report.stage = 'refresh group roster'
  await openMembers('synthetic@chatroom')
  await until(() => textIn(panel, '共 2 人'))
  await until(() => js("document.querySelector('.group-members-refresh')?.disabled === false"))
  writeContacts('DELETE FROM chatroom_member WHERE room_id=3 AND member_id=1')
  await select('.group-members-refresh')
  await until(() => textIn(panel, '共 1 人'))
  assert.equal(await textIn(panel, '群内合成昵称'), false)
  await until(() => js("document.querySelector('.group-members-refresh')?.disabled === false"))
  writeContacts('DELETE FROM chatroom_member WHERE room_id=3')
  await select('.group-members-refresh')
  // Refresh retains the previous list on a failed read and explicitly identifies it.
  await until(() => textIn(panel, '本地尚未保存该群成员资料'))
  await js("location.hash='/analytics/group'")
  await until(() => js("[...document.querySelectorAll('.group-item')].some(row => row.textContent.includes('synthetic@chatroom') && row.textContent.includes('人数未读取'))"))
  report.checks.push('刷新读取当前资料，已退出成员不会从旧缓存回来，缺失资料显示人数未读取')
  report.passed=true
 }catch(error){report.error=String(error?.stack||error);if(win&&!win.isDestroyed())try{fs.writeFileSync(path.join(profile,'group-failure.png'),(await win.webContents.capturePage()).toPNG())}catch{}}
 finally{fs.writeFileSync(path.join(profile,'group-result.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)}
}
