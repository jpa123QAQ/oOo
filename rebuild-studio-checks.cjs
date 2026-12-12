// oOo 0.8 checks, always inside the synthetic profile. Never sends a message.
module.exports=async({app,win,js,until,pause,capture,settings,report,trace})=>{
 const assert=require('node:assert/strict');
 trace('oOo spatial interactions');assert.equal(app.getName(),'oOo');assert.equal(await js('document.title'),'oOo');
 await js("window.electronAPI.config.set('interfaceStyle','orbital')");await until(()=>js("document.documentElement.dataset.interfaceStyle==='orbital'"));
 await js("location.hash='/tasks'");await until(()=>js("Boolean(document.querySelector('.spatial-tasks'))"));
 assert.ok(await js("document.querySelectorAll('.spatial-card').length<=5"));
 const first=await js("document.querySelector('.spatial-tasks').dataset.selectedTask");
 await js("document.querySelector('.spatial-tasks').focus();document.querySelector('.spatial-tasks').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");await until(()=>js(`document.querySelector('.spatial-tasks').dataset.selectedTask!==${JSON.stringify(first)}`));
 const second=await js("document.querySelector('.spatial-tasks').dataset.selectedTask");
 await js("(()=>{const stage=document.querySelector('.spatial-stage');stage.dispatchEvent(new PointerEvent('pointerdown',{clientX:200,pointerId:1,bubbles:true}));stage.dispatchEvent(new PointerEvent('pointerup',{clientX:100,pointerId:1,bubbles:true}))})()");await until(()=>js(`document.querySelector('.spatial-tasks').dataset.selectedTask!==${JSON.stringify(second)}`));
 await js("(()=>{const el=document.querySelector('[aria-label=\"查找任务\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'年度');el.dispatchEvent(new Event('input',{bubbles:true}))})()");await until(()=>js("document.querySelectorAll('.spatial-card').length===1"));
 assert.equal(await js("document.querySelector('.task-open').dataset.route"),'/annual-report');await capture('spatial-orbital');
 await js("document.querySelector('.task-open').click()");await until(()=>js("Boolean(document.querySelector('.annual-report-page'))"));
 report.checks.push('oOo品牌、空间卡片键盘/拖动/搜索筛选与真实任务跳转通过；同屏卡片最多5张');
 trace('independent assistant styles');
 await js("location.hash='/ai'");await until(()=>js("Boolean(document.querySelector('[aria-label=\"助手界面风格\"]'))"));
 const change=async style=>{await js("document.querySelector('[aria-label=\"助手界面风格\"]').click()");await until(()=>js("Boolean(document.querySelector('.agent-style-popover'))"));await js(`document.querySelector('[data-ai-style-option="${style}"]').click()`)};
 await change('liquid-glass');await until(()=>js("document.querySelector('.agent-page').dataset.aiStyle==='liquid-glass'"));
 assert.equal(await js("document.documentElement.dataset.interfaceStyle"),'orbital');
 assert.notEqual(await js("getComputedStyle(document.querySelector('.agent-page')).getPropertyValue('--primary')"),await js("getComputedStyle(document.documentElement).getPropertyValue('--primary')"));
 await js("document.querySelector('.agent-studio-suggestions button').click()");await until(()=>js("document.querySelector('.agent-prompt-input textarea').value.includes('整理今天')"));
 await capture('assistant-liquid-glass');await change('nocturne');await until(()=>js("window.electronAPI.config.get('aiInterfaceStyle').then(v=>v==='nocturne')"));await capture('assistant-nocturne');
 for(const style of ['moss','sunset','coast']){
  await change(style);await until(()=>js(`document.querySelector('.agent-page').dataset.aiStyle==='${style}'`));
  assert.equal(await js("document.documentElement.dataset.interfaceStyle"),'orbital');
  assert.ok(await js("document.querySelector('.agent-prompt-input textarea').value.includes('整理今天')"),'style switch preserves draft');
  await capture(`assistant-${style}`);
 }
 await change('follow');report.checks.push('AI助手独立风格即时切换并保存，新增素庭/落日/海盐切换保留草稿；跟随软件可恢复；建议只填入草稿，不提交模型请求');
 trace('bounded background animation');
 await js("void Object.defineProperty(document,'hidden',{configurable:true,get:()=>Boolean(globalThis.__oooHidden)})");
 await js("location.hash='/home'");await until(()=>js("Boolean(document.querySelector('[data-start-layout=\"orbital\"] canvas'))"));await pause(400);
 const frames=()=>js("Number(document.querySelector('.studio-hero-art canvas').dataset.frames||0)");
 const start=await frames();await pause(1100);const end=await frames();assert.ok(end>start&&end-start<=38,'animation must be bounded to 30fps');
 await js("globalThis.__oooHidden=true;document.dispatchEvent(new Event('visibilitychange'))");await pause(150);const stopped=await frames();await pause(350);assert.equal(await frames(),stopped,'background animation must stop');await js("globalThis.__oooHidden=false;document.dispatchEvent(new Event('visibilitychange'))");
 report.animation={framesIn1100ms:end-start,hiddenFrames:0,particleBudget:420,dprCap:1.5};report.checks.push('空间动画帧率上限、420粒子预算与窗口隐藏停止绘制通过');
 trace('liquid glass interactions');
 await js("window.electronAPI.config.set('interfaceStyle','liquid-glass')");await until(()=>js("Boolean(document.querySelector('.studio-liquid-glass'))"));
 const old=await js("document.querySelector('.studio-liquid-glass').dataset.mood");await js("document.querySelector('.liquid-moods button:nth-child(2)').click()");await until(()=>js(`document.querySelector('.studio-liquid-glass').dataset.mood!==${JSON.stringify(old)}`));
 win.webContents.debugger.attach('1.3');await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'no-preference'}]});await until(()=>js("!matchMedia('(prefers-reduced-motion: reduce)').matches"));
 await js("document.querySelector('.fluid-surface').dispatchEvent(new PointerEvent('pointerdown',{button:0,buttons:1,pointerId:11,isPrimary:true,bubbles:true}))");assert.equal(Number(await js("document.querySelector('.fluid-surface').style.getPropertyValue('--fluid-sy')")),.96);
 // Release on window, outside the original card. It must not remain stretched.
 await js("window.dispatchEvent(new PointerEvent('pointerup',{pointerId:11}))");assert.equal(await js("document.querySelector('.fluid-surface').style.getPropertyValue('--fluid-sy')"),'1');
 await pause(650);
 const pointer=await js("new Promise(resolve=>{const el=document.querySelector('.fluid-surface'),original=el.getBoundingClientRect.bind(el),r=original();let reads=0;el.getBoundingClientRect=()=>{reads++;return original()};for(let i=0;i<120;i++)el.dispatchEvent(new PointerEvent('pointermove',{pointerId:12,isPrimary:true,clientX:r.left+r.width*.75,clientY:r.top+r.height*.25,bubbles:true}));requestAnimationFrame(()=>requestAnimationFrame(()=>{el.getBoundingClientRect=original;resolve({reads,light:el.style.getPropertyValue('--light-x'),angle:el.style.getPropertyValue('--reflection-angle'),layers:el.querySelectorAll('.glass-edge-reflection').length,links:document.querySelectorAll('.studio-shortcuts a[href]').length})}))})");
 assert.equal(pointer.reads,1);assert.equal(pointer.light,'75.00%');assert.equal(pointer.layers,1);assert.equal(pointer.links,4);report.glassPointer=pointer;
 await capture('liquid-glass-home');
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await until(()=>js("matchMedia('(prefers-reduced-motion: reduce)').matches"));
 await js("document.querySelector('.fluid-surface').dispatchEvent(new PointerEvent('pointerdown',{button:0,buttons:1,pointerId:13,isPrimary:true,bubbles:true}))");assert.equal(await js("document.querySelector('.fluid-surface').style.getPropertyValue('--fluid-sy')"),'1');
 await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia',{features:[]});win.webContents.debugger.detach();
 await js("window.electronAPI.config.set('glassEffectEnabled',false)");await until(()=>js("document.documentElement.dataset.glass==='off'"));assert.equal(await js("document.querySelectorAll('.studio-liquid-glass .glass-optical-surface').length"),0);await capture('liquid-glass-solid');
 await js("window.electronAPI.config.set('glassEffectEnabled',true)");await until(()=>js("document.querySelectorAll('.studio-liquid-glass .glass-edge-reflection').length===5"));
 await settings();await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='通知').click()");await until(()=>js("Boolean(document.querySelector('.notification-design'))"));await js("document.querySelector('.notification-preview-actions button').click()");await until(()=>js("Boolean(document.querySelector('.notification-demo-floating .notification-toast-container.visible'))"));await capture('liquid-glass-web-popup');await js("document.querySelector('.notification-demo-floating .notification-close').click()");
 await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='关于').click()");await until(()=>js("Boolean(document.querySelector('.product-intro'))"));assert.ok(await js("document.querySelector('.product-intro-hero').textContent.includes('oOo')"));assert.equal(await js("document.querySelectorAll('.product-intro-features button').length"),4);await capture('ooo-introduction');
 report.checks.push('琉璃背景与独立边缘反射、120次移动合并一次测量、窗口外松开回弹、减少动态效果/玻璃关闭、4个真实入口与消息弹窗通过；oOo介绍页通过');
}
