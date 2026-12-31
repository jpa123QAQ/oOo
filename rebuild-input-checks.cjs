// Focused AI composer regression using the real application window and synthetic data.
module.exports=async({app,profile})=>{
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
 const report={passed:false,syntheticAccountOnly:true,pages:[],modelRequests:0};let win;
 let currentStage='startup';Object.defineProperty(report,'stage',{enumerable:true,get:()=>currentStage,set:value=>{currentStage=value;fs.writeFileSync(path.join(profile,'input-progress.json'),JSON.stringify({stage:value,pages:report.pages.length}))}});
 const frame=async()=>{
   for(let attempt=0;attempt<3;attempt++){
     try{
       const image=await win.webContents.capturePage()
       if(!image.isEmpty())return image
     }catch(error){if(!String(error).includes('UnknownVizError'))throw error}
     report.frameRetries=(report.frameRetries||0)+1
     await pause(200*(attempt+1))
   }
   throw Error('No valid compositor frame')
 }
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async fn=>{const end=Date.now()+90000;while(Date.now()<end){const value=await fn();if(value)return value;await pause(100)}throw Error('input acceptance timeout')};
 try{
 await app.whenReady();
 report.stage='application window';
 win=await until(()=>BrowserWindow.getAllWindows().find(candidate=>!candidate.isDestroyed()&&candidate.webContents.getURL().includes('/dist/index.html')&&!candidate.webContents.isLoadingMainFrame()));
 win.setSize(1400,900);
 win.webContents.setBackgroundThrottling(false);
 win.webContents.beginFrameSubscription(true,()=>{});
 report.hiddenWindow=!win.isVisible();
 const js=s=>win.webContents.executeJavaScript(s);
 report.stage='initial database connection';await until(()=>js("Boolean(document.querySelector('.studio-connection.online'))"));
 report.stage='AI route';await js("location.hash='/ai'");await until(()=>js("Boolean(document.querySelector('[aria-label=\"助手界面风格\"]'))"));
 const select=async style=>{await js("document.querySelector('[aria-label=\"助手界面风格\"]').click()");await until(()=>js("Boolean(document.querySelector('.agent-style-popover'))"));await js(`document.querySelector('[data-ai-style-option="${style}"]').click()`)};
 const modes=[['light','浅色'],['dark','深色']];
 for(const [mode,label]of modes){
  await js("location.hash='/settings'");await until(()=>js("Boolean(document.querySelector('.settings-page'))"));await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='外观').click()");await until(()=>js("Boolean(document.querySelector('.mode-btn'))"));await js(`[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('${label}')).click()`);await until(()=>js(`document.documentElement.dataset.mode==='${mode}'`));await js("location.hash='/ai'");await until(()=>js("Boolean(document.querySelector('.agent-studio-suggestions'))"));
  for(const style of ['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','moss','sunset','coast','liquid-glass']){
   report.stage=style+' '+mode;fs.writeFileSync(path.join(profile,'input-progress.json'),JSON.stringify({stage:report.stage,pages:report.pages.length}));await select(style);await until(()=>js(`document.querySelector('.agent-page').dataset.aiStyle==='${style}'`));await js("document.querySelector('.agent-studio-suggestions button').click()");await pause(600);
   const state=await js("(()=>{const t=document.querySelector('.agent-prompt-input textarea'),p=document.querySelector('.agent-prompt-input [data-slot=\"input-group\"]'),b=document.querySelector('.agent-prompt-footer button[type=\"submit\"]');t.focus();return{outline:getComputedStyle(t).outlineStyle,border:getComputedStyle(t).borderTopWidth,radius:parseFloat(getComputedStyle(p).borderTopLeftRadius),button:getComputedStyle(b).backgroundColor,overflow:document.body.scrollWidth>innerWidth+1,text:t.value}})()");assert.equal(state.outline,'none');assert.equal(state.border,'0px');assert.ok(state.radius>=24);assert.equal(state.overflow,false);assert.ok(state.text.includes('整理今天'));assert.notEqual(state.button,'rgb(0, 132, 255)');
   const file=`assistant-${style}-${mode}.png`;fs.writeFileSync(path.join(profile,file),(await frame()).toPNG());report.pages.push({style,mode,file,...state});
   if(style==='liquid-glass'){
    await js("document.querySelector('[aria-label=\"助手界面风格\"]').click()");await until(()=>js("Boolean(document.querySelector('.agent-style-popover'))"));await pause(350);
    const menu=await js("(()=>{const p=document.querySelector('.agent-style-popover'),r=p.getBoundingClientRect();return{options:p.querySelectorAll('[role=option]').length,radius:parseFloat(getComputedStyle(p).borderTopLeftRadius),withinViewport:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,selected:document.activeElement.dataset.aiStyleOption,nativeSelect:Boolean(document.querySelector('.agent-header-actions select'))}})()");assert.equal(menu.options,16);assert.equal(menu.selected,'liquid-glass');assert.equal(menu.withinViewport,true);assert.equal(menu.nativeSelect,false);assert.ok(menu.radius>=20);
    fs.writeFileSync(path.join(profile,`style-picker-${mode}.png`),(await frame()).toPNG());
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Home',bubbles:true}))");assert.equal(await js("document.activeElement.dataset.aiStyleOption"),'follow');await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))");assert.equal(await js("document.activeElement.dataset.aiStyleOption"),'internal-beyond');
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");await until(()=>js("!document.querySelector('.agent-style-popover')"));assert.equal(await js("document.activeElement.getAttribute('aria-label')"),'助手界面风格');
    report.picker={...(report.picker||{}),[mode]:menu,keyboard:true,escapeRestoresFocus:true};
   }
  }
 }
 report.stage='pink theme settings';await js("location.hash='/settings'");await until(()=>js("Boolean(document.querySelector('.settings-tabs'))"));await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='外观').click()");await until(()=>js("Boolean(document.querySelector('[data-style=\"liquid-glass\"]'))"));await js("document.querySelector('[data-style=\"liquid-glass\"]').click();[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('浅色')).click()");await until(()=>js("document.documentElement.dataset.mode==='light'&&document.documentElement.dataset.interfaceStyle==='liquid-glass'"));
 report.stage='pink home';await js("location.hash='/home'");await until(()=>js("Boolean(document.querySelector('.studio-liquid-glass'))"));await pause(500);fs.writeFileSync(path.join(profile,'pink-home.png'),(await frame()).toPNG());
 report.stage='rounded chat composer';
 await js("location.hash='/chat'");await until(()=>js("Boolean([...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')))"));await js("[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')).click()");await until(()=>js("Boolean(document.querySelector('.composer-surface textarea'))"));
 await until(()=>js("Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)'))"));
 const composer=await js("(()=>{const p=document.querySelector('.composer-surface'),t=p.querySelector('textarea');t.focus();return{radius:parseFloat(getComputedStyle(p).borderTopLeftRadius),outline:getComputedStyle(t).outlineStyle,border:getComputedStyle(t).borderTopWidth,synthetic:true}})()");assert.ok(composer.radius>=20);assert.equal(composer.outline,'none');assert.equal(composer.border,'0px');report.composer=composer;await pause(650);fs.writeFileSync(path.join(profile,'rounded-composer.png'),(await frame()).toPNG());
 report.passed=true;
 }catch(error){report.error=String(error);if(win&&!win.isDestroyed()){try{fs.writeFileSync(path.join(profile,'failure.png'),(await frame()).toPNG())}catch{report.failureFrameUnavailable=true}}}finally{if(win&&!win.isDestroyed())win.webContents.endFrameSubscription();fs.writeFileSync(path.join(profile,'input-test-result.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)}
}
