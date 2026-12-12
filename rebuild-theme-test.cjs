// Renderer acceptance in an isolated synthetic account. No network messages or desktop capture.
module.exports=async({app,profile})=>{
 if(process.argv.includes('--rebuild-conversation-tools-test'))return require('./rebuild-conversation-tools-test.cjs')({app,profile});
 if(process.argv.includes('--rebuild-maintenance-test'))return require('./rebuild-maintenance-test.cjs')({app,profile});
 if(process.argv.includes('--rebuild-incoming-test'))return require('./rebuild-incoming-checks.cjs')({app,profile});
 if(process.argv.includes('--rebuild-group-test'))return require('./rebuild-group-test.cjs')({app,profile});
 if(process.argv.includes('--rebuild-popup-test'))return require('./rebuild-popup-checks.cjs')({app,profile});
 if(process.argv.includes('--rebuild-layout-performance-test'))return require('./rebuild-layout-performance-test.cjs')({app,profile});
 if(process.argv.includes('--rebuild-home-test'))return require('./rebuild-home-checks.cjs')({app,profile});
 if(process.argv.includes('--rebuild-input-test'))return require('./rebuild-input-checks.cjs')({app,profile});
 if(process.argv.includes('--rebuild-visual-audit'))return require('./rebuild-visual-audit.cjs')({app,profile});
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
 const report={passed:false,syntheticAccountOnly:true,desktopCapture:false,checks:[],styles:[]};let child,win,aiServer;
 const styleIds=process.argv.includes('--rebuild-nature-style-test')?['moss','sunset','coast']:['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast'];
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),deadline=Date.now()+720000;
 const trace=stage=>{report.stage=stage;fs.writeFileSync(path.join(profile,'design-progress.json'),JSON.stringify({stage,checks:report.checks,styles:report.styles}))};
 const until=async fn=>{const end=Math.min(deadline,Date.now()+20000);while(Date.now()<end){const v=await fn();if(v)return v;await pause(120)}throw Error('design acceptance timeout: '+report.stage)};
 try{
  await app.whenReady();
  if(process.argv.includes('--rebuild-headless-audit')&&!process.argv.includes('--rebuild-live-chat-test')){
   await pause(800);win=new BrowserWindow({show:false,width:1400,height:900,webPreferences:{offscreen:true,preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});await win.loadFile(path.join(app.getAppPath(),'dist/index.html'));await until(()=>win.webContents.executeJavaScript("Boolean(document.querySelector('[data-start-layout]'))"));await pause(800);
  }
  const startupDeadline=Date.now()+90000;
  while(!win&&Date.now()<startupDeadline){win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html')&&!/notification-window|onboarding-window|agreement-window|error-window/.test(w.webContents.getURL())&&w.getSize()[0]>=700&&w.getSize()[1]>=500&&!w.webContents.isLoadingMainFrame());if(!win)await pause(150)}
  if(!win)throw Error('Main application window did not become ready');
  win.webContents.setBackgroundThrottling(false);win.setSize(1400,900);if(!process.argv.includes('--rebuild-headless-audit'))win.show();
  if (process.argv.includes('--rebuild-live-chat-test')) win.webContents.beginFrameSubscription(true,()=>{});
  await win.webContents.executeJavaScript("void Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});void Object.defineProperty(document,'hidden',{configurable:true,get:()=>false})");
  const js=s=>win.webContents.executeJavaScript(s),settle=async()=>{await js('new Promise(r=>{const timer=setTimeout(r,300);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(timer);r()}))})');await pause(450)};
  const settings=async()=>{await js("location.hash='/settings'");await until(()=>js("Boolean(document.querySelector('.settings-page'))"));await js("if(!document.querySelector('.interface-style-picker'))[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='外观')?.click()");await until(()=>js("Boolean(document.querySelector('.interface-style-picker'))"));await settle()};
  const tasks=async()=>{await js("location.hash='/tasks'");await until(()=>js("Boolean(document.querySelector('.task-selector'))"))};
  const capture=async name=>{await settle();fs.writeFileSync(path.join(profile,name+'.png'),(await win.webContents.capturePage()).toPNG())};
  if(!process.argv.includes('--rebuild-live-chat-test')){
  await settings();assert.deepEqual(await js("[...document.querySelectorAll('.interface-style-card strong')].map(e=>e.textContent)"),['素庭','落日','海盐','星序','夜航','白序','琉璃','默认','莱茵生命','硅光','引力','透镜','点阵','序曲','边界之外']);
  report.checks.push('十五种风格均可从实际设置控件选择');
  await capture('style-gallery');
  for(const id of styleIds){
   trace('style '+id);
   await settings();await js(`document.querySelector('[data-style="${id}"]').click()`);await until(()=>js(`document.documentElement.dataset.interfaceStyle==='${id}' && document.querySelector('[data-style="${id}"]').getAttribute('aria-checked')==='true'`));
   assert.equal(await js("window.electronAPI.config.get('interfaceStyle')"),id);
   const colors=[];
   for(const [mode,label] of [['light','浅色'],['dark','深色']]){
    trace(id+' '+mode);
    await settings();await js(`[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('${label}')).click()`);await until(()=>js(`document.documentElement.dataset.mode==='${mode}'`));await tasks();await settle();
    colors.push(await js("getComputedStyle(document.documentElement).getPropertyValue('--bg-primary').trim()"));
    assert.ok(await js("parseFloat(getComputedStyle(document.querySelector('.task-open')).borderTopLeftRadius)>=8"));
    await capture(`${id}-${mode}`);
    await js("location.hash='/home'");await until(()=>js(`Boolean(document.querySelector('[data-start-layout="${id}"]'))`));await capture(`start-${id}-${mode}`);
   }
   assert.notEqual(colors[0],colors[1],id+' must adapt to light/dark');report.styles.push({id,light:colors[0],dark:colors[1],persisted:true});
  }
  report.checks.push(`${styleIds.length}种风格的浅色/深色、实际配色、圆角与配置持久化通过`);
  report.checks.push(`${styleIds.length}种风格的独立开始页构图通过`);
  trace('archive navigation');
  await settings();await js("document.querySelector('[data-style=\"rhine-lab\"]').click();[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('浅色')).click()");await tasks();await settle();
  const first=await js("document.querySelector('.task-selector').dataset.selectedTask");
  await js("document.querySelector('.task-selector').focus();document.querySelector('.task-selector').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");await until(()=>js(`document.querySelector('.task-selector').dataset.selectedTask!==${JSON.stringify(first)}`));
  await js("document.querySelector('.task-categories button').click()");await until(()=>js("document.querySelector('.task-selector').dataset.selectedTask==='chat'"));
  assert.ok(await js("document.querySelector('.task-archive-card.selected .task-art').innerHTML===document.querySelector('.sidebar [href=\"#/chat\"] .nav-icon svg').innerHTML"),'archive icon must match the original sidebar icon');
  for(let i=0;i<3;i++){await js("document.querySelector('[aria-label=\"下一份档案\"]').click()");await pause(30)}
  assert.equal(await js("document.querySelector('.task-selector').dataset.selectedTask"),'chat');
  await js("document.querySelector('.task-categories button:nth-child(2)').click()");await until(()=>js("document.querySelector('.task-selector').dataset.selectedTask==='gallery'"));
  await js("document.querySelector('[aria-label=\"下一份档案\"]').click()");await until(()=>js("document.querySelector('.task-selector').dataset.selectedTask==='official'"));
  assert.equal(await js("document.querySelector('.task-open').dataset.route"),'/advanced?tab=official');await js("document.querySelector('.task-open').click()");
  await until(()=>js("Boolean([...document.querySelectorAll('.advanced-nav button.selected')].find(e=>e.textContent==='公众号文章导出'))"));
  report.checks.push('档案分类、键盘切列、上下循环与公众号任务深链接正确');
  trace('archive search and persistence');
  await tasks();await js("(()=>{const input=document.querySelector('[aria-label=\"查找任务\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'年度');input.dispatchEvent(new Event('input',{bubbles:true}))})()");
  await until(()=>js("document.querySelectorAll('.task-search-result').length===1"));await js("document.querySelector('.task-search-result').click()");await until(()=>js("document.querySelector('.task-selector').dataset.selectedTask==='annual'"));
  win.webContents.reload();await until(()=>!win.webContents.isLoadingMainFrame());await until(()=>js("document.querySelector('.task-selector')?.dataset.selectedTask==='annual'"));assert.equal(await js("document.documentElement.dataset.interfaceStyle"),'rhine-lab');
  report.checks.push('查找任务、任务选中状态及风格在重载后保留');
  trace('cross window');
  child=new BrowserWindow({show:false,webPreferences:{preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,webSecurity:true}});await child.loadURL(win.webContents.getURL());await until(()=>child.webContents.executeJavaScript("document.documentElement.dataset.interfaceStyle==='rhine-lab'"));
  await settings();await js("document.querySelector('[data-style=\"lens\"]').click()");await until(()=>child.webContents.executeJavaScript("document.documentElement.dataset.interfaceStyle==='lens'"));report.checks.push('跨窗口同步风格');
  trace('global glass');
  await js("document.querySelector('[role=\"switch\"][aria-label=\"全局毛玻璃\"]').click()");await until(()=>js("document.documentElement.dataset.glass==='off'"));await until(()=>child.webContents.executeJavaScript("document.documentElement.dataset.glass==='off'"));
  assert.equal(await js("getComputedStyle(document.querySelector('.settings-modal-overlay')).backdropFilter"),'none');assert.equal(await js("window.electronAPI.config.get('glassEffectEnabled')"),false);
  await js("document.querySelector('[role=\"switch\"][aria-label=\"全局毛玻璃\"]').click()");await until(()=>js("document.documentElement.dataset.glass==='on'"));
  await js("(()=>{const input=document.querySelector('[aria-label=\"毛玻璃模糊强度\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'85');input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new KeyboardEvent('keyup',{key:'ArrowRight',bubbles:true}))})()");
  await until(()=>js("window.electronAPI.config.get('glassBlurStrength').then(value=>value===85)"));await until(()=>child.webContents.executeJavaScript("getComputedStyle(document.documentElement).getPropertyValue('--global-glass-blur').trim()==='27.2px'"));
  report.checks.push('全局毛玻璃开关、强度保存与其他窗口同步通过');
  await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='通知').click()");await until(()=>js("Boolean(document.querySelector('.notification-design'))"));
  trace('notification preview');
  await js("document.querySelector('.notification-preview-actions button').click()");await until(()=>js("Boolean(document.querySelector('.notification-demo-floating .notification-toast-container.visible'))"));
  assert.equal(await js("getComputedStyle(document.querySelector('.notification-demo-floating .liquid-glass')).borderTopLeftRadius"),'24px');
  await capture('liquid-glass-notification');
  await js("document.querySelector('.notification-demo-floating .notification-close').click();document.querySelector('.notification-preview-actions button').click()");await pause(650);
  assert.ok(await js("Boolean(document.querySelector('.notification-demo-floating .notification-toast-container.visible'))"),'an old exit timer must not dismiss a newer popup');
  await js("document.querySelector('.notification-demo-floating .notification-open').click()");await until(()=>js("!document.querySelector('.notification-demo-floating') && Boolean(document.querySelector('.notification-preview-opened'))"));
  trace('notification timeout');
  await js("document.querySelector('.notification-preview-actions button').click()");await until(()=>js("Boolean(document.querySelector('.notification-demo-floating'))"));await js("document.querySelector('.notification-demo-floating .notification-toast-container').dispatchEvent(new MouseEvent('mouseout',{bubbles:true,relatedTarget:document.body}));document.querySelector('.settings-close-btn')?.focus()");
  await until(()=>js("!document.querySelector('.notification-demo-floating')"));
  report.checks.push('实际液态玻璃消息弹窗：24px 圆角、关闭后立即重开、点击及超时清理通过');
  trace('themed annual reports');
  for(const id of styleIds){
   await js(`window.electronAPI.config.set('interfaceStyle','${id}')`);await until(()=>js(`document.documentElement.dataset.interfaceStyle==='${id}'`));
   await js("location.hash='/annual-report'");await until(()=>js("Boolean(document.querySelector('.annual-report-page')) && !document.querySelector('.annual-report-page .spin')"));await capture(`annual-picker-${id}`);
   await js("location.hash='/annual-report/view?year=0'");await until(()=>js(`Boolean(document.querySelector('.annual-report-window[data-report-style="${id}"]'))`));await pause(1400);await capture(`annual-report-${id}`);
   for(const scene of [1,9,10]){trace(`annual ${id} scene ${scene}`);await js(`document.querySelectorAll('.dot-nav')[${scene}].click()`);await until(()=>js(`document.querySelector('.annual-report-window').dataset.scene==='${scene}'`));await pause(1600);await capture(`annual-body-${id}-${scene}`)}
  }
  report.checks.push(`${styleIds.length}种年度报告选年页与生成后的报告正文均已应用对应风格`);
  }
  if(process.argv.includes('--rebuild-studio-test'))await require('./rebuild-studio-checks.cjs')({app,profile,win,js,until,pause,capture,settings,report,trace});
  trace('live chat refresh and own recall');
  report.pageVisibilityEmulated=true;
  await js("void Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'})");
  if(process.argv.includes('--rebuild-live-chat-test')){await until(()=>js("Boolean(document.querySelector('.studio-connection.online'))"))}
  trace('live chat route');
  await js("location.hash='/chat'");await until(()=>js("Boolean([...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')))"));
  await js("[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')).click()");await until(()=>js("Boolean(document.querySelector('.message-bubble.sent')) && Boolean(document.querySelector('.wechat-composer'))"));
  await until(()=>js("Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)'))"));await settle();
  report.chatLayout=await js("(()=>{const c=document.querySelector('.wechat-composer').getBoundingClientRect(),l=document.querySelector('.message-list').getBoundingClientRect();return{composerTop:c.top,listBottom:l.bottom,composerWidth:c.width,listWidth:l.width,listHeight:l.height}})()");
  assert.ok(report.chatLayout.composerTop>=report.chatLayout.listBottom-1&&Math.abs(report.chatLayout.composerWidth-report.chatLayout.listWidth)<2&&report.chatLayout.listHeight>100,'composer must stay below the timeline: '+JSON.stringify(report.chatLayout));
  const table='Msg_'+require('node:crypto').createHash('md5').update('friend').digest('hex'),write=require('./rebuild-synthetic-writer.cjs');
  trace('live chat install retention');
  const installed=await js("window.electronAPI.chat.installAntiRevokeTriggers(['friend'])");assert.equal(installed.rows[0].success,true);
  write(profile,'message/message_1.db',`PRAGMA journal_mode=WAL;INSERT INTO "${table}"(local_id,create_time,real_sender_id,message_content) VALUES(19,102,1,'本人同秒实时验证'),(20,103,2,'对方实时验证');`);
  trace('live chat incoming');
  await until(()=>js("document.querySelector('.message-area').textContent.includes('本人同秒实时验证') && document.querySelector('.message-area').textContent.includes('对方实时验证')"));
  write(profile,'message/message_1.db',`UPDATE "${table}" SET local_type=10002,message_content='<sysmsg type="revokemsg"><replacemsg>你撤回了一条消息</replacemsg></sysmsg>' WHERE local_id=19;`);
  await until(()=>js("[...document.querySelectorAll('.message-bubble.sent')].some(e=>e.textContent.includes('本人同秒实时验证')&&e.textContent.includes('你已撤回'))"));
  assert.equal(await js("document.querySelectorAll('.message-bubble.sent .message-recall-retained').length"),1);await capture('live-own-recall-and-composer');
  write(profile,'message/message_1.db',`UPDATE "${table}" SET server_id=9920 WHERE local_id=20;DELETE FROM "${table}" WHERE local_id=20;INSERT INTO "${table}"(local_id,create_time,real_sender_id,local_type,message_content) VALUES(21,104,2,10002,'<sysmsg type="revokemsg"><revokemsg><newmsgid>9920</newmsgid><replacemsg>朋友撤回了一条消息</replacemsg></revokemsg></sysmsg>');`);
  await until(()=>js("document.querySelector('.message-area').textContent.includes('朋友撤回了一条消息') && [...document.querySelectorAll('.message-bubble.received')].some(e=>e.textContent.includes('对方实时验证')&&e.textContent.includes('原消息已保留'))"));
  assert.equal(await js("Boolean(document.querySelector('.composer-send').disabled)"),true,'sending stays disabled without an explicit WeChat connection');
  report.checks.push('加密测试库提交后本人同秒消息、对方新消息、双方撤回原文与独立10002提示自动渲染，无手动刷新；发送组件未连接时不可发送');
  trace('live moments');
  await js("location.hash='/sns'");await until(()=>js("Boolean(document.querySelector('.sns-post-item'))"));await settle();
  write(profile,'sns/sns.db',`INSERT INTO SnsTimeLine VALUES(54321,'friend','<TimelineObject><id>54321</id><createTime>1700000300</createTime><contentDesc>朋友圈实时验证</contentDesc></TimelineObject>','{}');`);
  await until(()=>js("document.querySelector('.sns-page-layout').textContent.includes('朋友圈实时验证')"));
  write(profile,'sns/sns.db',`UPDATE SnsTimeLine SET content='<TimelineObject><id>54321</id><createTime>1700000300</createTime><contentDesc>朋友圈实时验证</contentDesc><likeList><like><nickname>合成点赞者</nickname></like></likeList><commentList><comment><id>1</id><nickname>合成评论者</nickname><content>实时评论验证</content></comment></commentList></TimelineObject>' WHERE tid=54321;`);
  await until(()=>js("document.querySelector('.sns-page-layout').textContent.includes('实时评论验证') && document.querySelector('.sns-page-layout').textContent.includes('合成点赞者')"));
  assert.equal(await js("[...document.querySelectorAll('.sns-post-item')].filter(e=>e.textContent.includes('朋友圈实时验证')).length"),1);await capture('live-moments');
  await js("[...document.querySelectorAll('.sns-post-item')].find(e=>e.textContent.includes('朋友圈实时验证')).querySelector('.author-name-trigger').click()");await until(()=>js("Boolean(document.querySelector('.contact-sns-dialog')) && document.querySelector('.contact-sns-dialog').textContent.includes('朋友圈实时验证')"));
  write(profile,'sns/sns.db',`UPDATE SnsTimeLine SET content='<TimelineObject><id>54321</id><createTime>1700000300</createTime><contentDesc>朋友圈实时验证</contentDesc><likeList><like><nickname>合成点赞者</nickname></like></likeList><commentList><comment><id>1</id><nickname>合成评论者</nickname><content>联系人弹窗实时验证</content></comment></commentList></TimelineObject>' WHERE tid=54321;`);
  await until(()=>js("document.querySelector('.contact-sns-dialog').textContent.includes('联系人弹窗实时验证')"));await capture('live-contact-moments');await js("document.querySelector('.contact-sns-dialog-overlay').click()");
  report.checks.push('朋友圈主页和联系人弹窗的新动态、同一动态的评论和点赞在缓存提交后自动更新，无重复动态和手动刷新');
  trace('AI footprint');
  const now=Math.floor(Date.now()/1000);
  write(profile,'message/message_1.db',`INSERT INTO "${table}"(local_id,create_time,real_sender_id,message_content) VALUES(30,${now-1},2,'足迹收信验证'),(31,${now},1,'足迹回复验证');`);
  await js("location.hash='/footprint'");await until(()=>js("Boolean(document.querySelector('.footprint-timeline')) && !document.querySelector('.footprint-loading')"));
  assert.ok(await js("document.querySelector('.my-footprint-page').textContent.includes('演示备注')"),'footprint loads despite an older session summary');
  let aiCalls=0,aiDelay=0,aiPayload;
  aiServer=require('node:http').createServer((req,res)=>{let body='';req.on('data',b=>body+=b);req.on('end',()=>{aiCalls++;aiPayload=JSON.parse(body);setTimeout(()=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'今天与1人聊天，回复率100%。建议保持及时沟通。'}}]}))},aiDelay)})});
  await new Promise(resolve=>aiServer.listen(0,'127.0.0.1',resolve));
  await js(`Promise.all(Object.entries({aiFootprintEnabled:true,aiModelApiBaseUrl:'http://127.0.0.1:${aiServer.address().port}/v1',aiModelApiKey:'synthetic-only',aiModelApiModel:'synthetic-footprint',aiModelProfilesJson:'[]'}).map(([key,value])=>window.electronAPI.config.set(key,value)))`);
  const generate="[...document.querySelectorAll('.toolbar-actions button')].find(e=>e.textContent.includes('AI 总结')).click()";
  await js(generate);await until(()=>js("document.querySelector('.footprint-ai-result-success')?.textContent.includes('回复率100%')"));
  assert.equal(aiCalls,1);assert.ok(aiPayload.messages.some(m=>m.content.includes('回复率：100.0%')));await capture('ai-footprint');
  aiDelay=1800;await js(generate);await until(()=>aiCalls===2);await js("[...document.querySelectorAll('.preset-chip')].find(e=>e.textContent==='昨天').click()");await until(()=>js("!document.querySelector('.footprint-loading')"));await pause(2100);
  assert.equal(await js("Boolean(document.querySelector('.footprint-ai-result'))"),false,'old AI response must not attach to a new date');
  await js("window.electronAPI.config.set('aiFootprintEnabled',false)");
  report.checks.push('足迹真实统计与本机模拟AI接口总结成功；会话摘要滞后仍能读取，切换日期后旧AI结果被丢弃，无外部模型请求');
  await js("window.electronAPI.config.set('interfaceStyle','lens')");
  trace('compact layout');
  win.setSize(820,680);await settings();await settle();assert.ok(await js("document.body.scrollWidth<=innerWidth+1"));assert.ok(await js("document.querySelector('.settings-page').getBoundingClientRect().top>=document.querySelector('.title-bar').getBoundingClientRect().bottom"));
  await tasks();await capture('compact-task-selector');assert.ok(await js("document.body.scrollWidth<=innerWidth+1"));report.checks.push('820×680 小窗口无横向溢出，设置面板可见');
  report.passed=true;
 }catch(error){report.error=String(error);if(win&&!win.isDestroyed()){try{fs.writeFileSync(path.join(profile,'failure.png'),(await win.webContents.capturePage()).toPNG())}catch{}}}
 finally{aiServer?.close();child?.destroy();fs.writeFileSync(path.join(profile,'theme-test-result.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)}
}
