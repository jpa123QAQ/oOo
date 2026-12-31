// Synthetic visual audit: renders existing entry pages, never clicks a destructive or network action.
module.exports=async({app,profile})=>{
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path');
 const report={passed:false,syntheticAccountOnly:true,scope:'页面入口与空/合成数据的视觉检查；不等同于业务功能验收',pages:[],errors:[]};let win;
 const folder=path.join(profile,'module-screens');fs.mkdirSync(folder,{recursive:true});
 const pause=ms=>new Promise(r=>setTimeout(r,ms));const until=async fn=>{const end=Date.now()+18000;while(Date.now()<end){if(await fn())return;await pause(100)}throw Error('page did not become ready: '+String(fn).slice(0,150))};
 try{await app.whenReady();if(process.argv.includes('--rebuild-headless-audit')){await pause(800);win=new BrowserWindow({show:false,width:1400,height:900,webPreferences:{offscreen:true,preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});await win.loadFile(path.join(app.getAppPath(),'dist/index.html'));await until(()=>win.webContents.executeJavaScript("Boolean(document.querySelector('[data-start-layout]'))"));await pause(800)}const startupDeadline=Date.now()+90000;while(!win&&Date.now()<startupDeadline){win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html')&&!/notification-window|onboarding-window|agreement-window|error-window/.test(w.webContents.getURL())&&w.getSize()[0]>=700&&w.getSize()[1]>=500&&!w.webContents.isLoadingMainFrame());if(!win)await pause(150)}if(!win)throw Error('Main application window did not become ready');win.webContents.setBackgroundThrottling(false);if(!process.argv.includes('--rebuild-headless-audit'))win.show();win.setSize(1400,900);
 const js=s=>win.webContents.executeJavaScript(s);
 const routes=[['chat','/chat'],['contacts','/contacts'],['moments','/sns'],['gallery','/resources'],['analytics','/analytics'],['private-analysis','/analytics/private'],['group-analysis','/analytics/group'],['annual','/annual-report'],['dual','/dual-report'],['relationship','/relationship-analysis?session=friend'],['clone','/ai-clone?session=friend'],['tasks','/tasks'],['edits','/advanced?tab=history'],['official','/advanced?tab=official'],['media-recovery','/advanced?tab=media'],['export','/export'],['assistant','/ai'],['inbox','/insight-inbox'],['footprint','/footprint'],['backup','/backup'],['publications','/biz'],['accounts','/account-management'],['appearance','/settings'],['notifications','/settings'],['about','/settings']];
 const measureCorners=()=>Array.from(new Set(Array.from(document.querySelectorAll('body *')).flatMap(el=>{
   if(!(el instanceof HTMLElement)||el.offsetWidth<14||el.offsetHeight<14||el.getBoundingClientRect().top>=innerHeight)return []
   const css=getComputedStyle(el)
   if(css.visibility==='hidden'||css.opacity==='0')return []
   const visible=css.backgroundColor!=='rgba(0, 0, 0, 0)'||css.backgroundImage!=='none'||parseInt(css.borderLeftWidth)&&parseInt(css.borderTopWidth)||css.boxShadow!=='none'
   if(!visible&&!el.matches('button,input,select,textarea,[role=button]'))return []
   const radius=Math.max(...[css.borderTopLeftRadius,css.borderTopRightRadius,css.borderBottomRightRadius,css.borderBottomLeftRadius].map(x=>parseFloat(x)))
   if(radius>=8)return []
   return [(visible?'':'~')+el.localName+'.'+el.classList[0]+'='+radius]
 })))
 const styles=process.argv.includes('--rebuild-quick-audit')?['default']:process.argv.includes('--rebuild-nature-audit')?['moss','sunset','coast']:['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast'];
 if(process.argv.includes('--rebuild-live-style-audit')){
   const assert=require('node:assert/strict')
   const capture=async name=>{
    await pause(260)
    fs.writeFileSync(path.join(folder,name+'.png'),(await win.webContents.capturePage()).toPNG())
    const result=await js(`(()=>{const dock=document.querySelector('.style-live');return {
     module:document.documentElement.dataset.customModule,
     dock:dock?.scrollWidth<=dock?.clientWidth+1,
     height:dock?.getBoundingClientRect().bottom<=innerHeight,
     content:document.body.scrollWidth<=innerWidth+1
    }})()`)
    report.pages.push({name,...result})
    if(!result.dock||!result.height||!result.content)report.errors.push({name,...result})
   }
   await until(()=>js("location.hash === '#/home' && Boolean(document.querySelector('.studio-connection.online'))"))
   await js("location.hash='/chat'")
   await until(()=>js("[...document.querySelectorAll('.session-item')].some(x=>x.innerText.includes('演示备注'))"))
   await js("[...document.querySelectorAll('.session-item')].find(x=>x.innerText.includes('演示备注'))?.click()")
   await until(()=>js("Boolean(document.querySelector('.wechat-composer'))"))
   await js("location.hash='/settings'")
   await until(()=>js("Boolean(document.querySelector('.settings-page'))"))
   await js("[...document.querySelectorAll('.tab-btn')].find(x=>x.textContent==='外观').click()")
   await until(()=>js("Boolean(document.querySelector('.studio-enter'))"))
   const darkAudit=process.argv.includes('--rebuild-live-dark')
   if(darkAudit){
    await js("[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('深色')).click()")
    await until(()=>js("document.documentElement.dataset.mode==='dark'"))
   }
   await js("document.querySelector('.studio-enter').click()")
   await until(()=>js("Boolean(document.querySelector('.style-live')&&document.querySelector('.wechat-composer')&&!document.querySelector('.settings-page'))"))
   await capture('chat-live')
   await js("document.querySelector('.style-live .studio-chip').click()")
   await until(()=>js("Boolean(document.querySelector('.studio-ink section input'))"))
   await js(`(()=>{const el=document.querySelector('.studio-ink section input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'#874d9a');el.dispatchEvent(new Event('input',{bubbles:true}))})()`)
   await until(()=>js("getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()==='#874d9a'"))
   await js("document.querySelector('.studio-ink header button')?.click()")
   await js("document.querySelectorAll('.style-live nav button')[2].click()")
   await capture('chat-layout')
   assert.ok(await js("document.querySelector('.main-layout').getBoundingClientRect().right<=document.querySelector('.style-live').getBoundingClientRect().left"))
   await js("document.querySelector('.style-live .live-name').click()")
   await until(()=>js("Boolean(document.querySelector('.style-live.compact'))"))
   await capture('chat-compact')
   assert.ok(await js("document.querySelector('.main-layout').clientWidth>=innerWidth-4 && document.querySelector('.style-live').getBoundingClientRect().bottom<=document.querySelector('.title-bar').getBoundingClientRect().bottom"))
   await js("document.querySelector('.style-live .live-name').click()")
   for(const [name,route] of routes.filter(([id])=>!['chat','about','notifications'].includes(id))){
    await js('location.hash='+JSON.stringify(route))
    await pause(300)
    await until(()=>js("!document.querySelector('.route-loading')"))
    await capture(name)
    assert.notEqual(await js("getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()"),'#874d9a')
   }
   await js("location.hash='/chat'")
   await until(()=>js("getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()==='#874d9a'"))
   win.setSize(820,640)
   await pause(300)
   await js("document.querySelectorAll('.style-live nav button')[3].click()")
   await capture('small-chat')
   assert.ok(await js("document.querySelector('.style-live').classList.contains('left') && document.querySelector('.style-live').getBoundingClientRect().right<=document.querySelector('.wechat-composer').getBoundingClientRect().left"))
   await js("document.querySelector('.live-done').click()")
   await until(()=>js("!document.querySelector('.style-live')"))
   report.passed=report.errors.length===0
   return
 }
 await until(()=>js("Boolean(document.querySelector('.studio-connection.online'))"))
 for(const style of styles){
  await js(`window.electronAPI.config.set('interfaceStyle','${style}')`);await until(()=>js(`document.documentElement.dataset.interfaceStyle==='${style}'`));
  for(const [mode,label] of [['light','浅色'],['dark','深色']]){
   await js("location.hash='/settings'");await until(()=>js("Boolean(document.querySelector('.settings-page'))"));
   await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='外观')?.click()");await until(()=>js("Boolean(document.querySelector('.mode-btn'))"));
   await js(`[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('${label}')).click()`);await until(()=>js(`document.documentElement.dataset.mode==='${mode}'`));
  for(const [id,route] of routes){
   fs.writeFileSync(path.join(profile,'visual-audit-progress.json'),JSON.stringify({style,mode,page:id,complete:report.pages.length}));
   try{await js(`location.hash=${JSON.stringify(route)}`);await pause(220);await until(()=>js("!document.querySelector('.route-loading') && Boolean(document.querySelector('.main-layout'))"));
    const readySelector={relationship:'.relationship-overview',clone:'.clone-transcript',tasks:'.task-open',export:'.export-keepalive-page.active .export-v2-page'}[id];
    if(readySelector)await until(()=>js(`Boolean(document.querySelector(${JSON.stringify(readySelector)}))`));
    if(id==='chat'){await until(()=>js("Boolean([...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')))"));await js("[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')).click()");await until(()=>js("Boolean(document.querySelector('.wechat-composer')) && Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)'))"));await pause(350)}
    if(route==='/settings'){await until(()=>js("Boolean(document.querySelector('.settings-page'))"));const tab=id==='notifications'?'通知':id==='about'?'关于':'外观';await js(`[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent===${JSON.stringify(tab)})?.click()`)}
    await pause(140);const file=`${style}--${mode}--${id}.png`;fs.writeFileSync(path.join(folder,file),(await win.webContents.capturePage()).toPNG());
    const geometry=await js("(()=>{const main=document.querySelector('main.content'),settings=document.querySelector('.settings-page'),title=document.querySelector('.title-bar'),c=document.querySelector('.wechat-composer')?.getBoundingClientRect(),l=document.querySelector('.message-list')?.getBoundingClientRect();return{bodyOverflow:document.body.scrollWidth>innerWidth+2,contentOverflow:!!main&&main.scrollWidth>main.clientWidth+4,settingsHidden:!!settings&&!!title&&settings.getBoundingClientRect().top<title.getBoundingClientRect().bottom-1,composerMisplaced:!!c&&!!l&&(c.top<l.bottom-1||Math.abs(c.width-l.width)>2||l.height<100),hasContent:!!document.querySelector('main.content')?.textContent.trim()}})()");
    const smallCorners=await js('('+measureCorners+')()')
    const square=smallCorners.filter(item=>/^(?:~?button\.(?:pill-btn|preset-chip|global-settings-btn|icon-btn)|(?:aside|div)\.(?:advanced-nav|sidebar|contacts-panel|feed-header|layout-pills|kpi-card|avatar-component))=/.test(item))
    if(square.length)report.errors.push({style,mode,page:id,square})
    report.pages.push({style,mode,page:id,route,file,geometry,smallCorners});if(geometry.bodyOverflow||geometry.settingsHidden||geometry.composerMisplaced||!geometry.hasContent)report.errors.push({style,mode,page:id,geometry});
   }catch(error){report.errors.push({style,mode,page:id,error:String(error)})}
  }
  }
 }
 report.passed=report.errors.length===0;
 }catch(error){report.error=String(error)}finally{fs.writeFileSync(path.join(profile,'module-visual-audit.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)}
}
