// Offscreen, synthetic-account homepage acceptance. No desktop capture or sending.
module.exports=async({app,profile})=>{
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');let win;
 const report={passed:false,syntheticAccountOnly:true,offscreen:true,pages:[],modelRequests:0,messagesSent:0};
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),until=async fn=>{const stop=Date.now()+30000;while(Date.now()<stop){if(await fn())return;await pause(100)}throw Error('home acceptance timeout')};
 try{await app.whenReady();await pause(800);win=new BrowserWindow({show:false,width:1400,height:900,webPreferences:{offscreen:true,preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});await win.loadFile(path.join(app.getAppPath(),'dist/index.html'));const js=s=>win.webContents.executeJavaScript(s);await until(()=>js("Boolean(document.querySelector('[data-start-layout]'))"));await pause(800);
 const styles=process.argv.includes('--rebuild-home-rhine-only')?['rhine-lab']:['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast'];
 for(const [width,height,mode,label]of [[1400,900,'light','浅色'],[1400,900,'dark','深色'],[1000,700,'light','浅色']]){
  win.setSize(width,height);
  for(const style of styles){
   fs.writeFileSync(path.join(profile,'home-progress.json'),JSON.stringify({style,width,mode,complete:report.pages.length}));
   await js("location.hash='/settings'");await until(()=>js("Boolean(document.querySelector('.settings-tabs'))"));await js("[...document.querySelectorAll('.settings-tabs .tab-btn')].find(e=>e.textContent==='外观').click()");await until(()=>js("Boolean(document.querySelector('[data-style]'))"));await js(`document.querySelector('[data-style="${style}"]').click();[...document.querySelectorAll('.mode-btn')].find(e=>e.textContent.includes('${label}')).click()`);await until(()=>js(`document.documentElement.dataset.interfaceStyle==='${style}'&&document.documentElement.dataset.mode==='${mode}'`));await js("location.hash='/home'");await until(()=>js(`Boolean(document.querySelector('[data-start-layout="${style}"]'))`));await pause(650);
   const state=await js("(()=>{const h=document.querySelector('[data-start-layout]'),c=document.querySelector('.content'),links=[...h.querySelectorAll('a[href]')].filter(a=>a.href.includes('#/'));return{heading:h.querySelector('h1')?.textContent||h.textContent.slice(0,60),links:links.map(a=>a.getAttribute('href')),openRoute:h.querySelector('.task-open')?.dataset.route||null,horizontalOverflow:document.body.scrollWidth>innerWidth+1||(c?c.scrollWidth>c.clientWidth+2:false),brokenImages:[...h.querySelectorAll('img')].filter(i=>i.complete&&i.naturalWidth===0).length,composition:[...h.children].map(e=>({tag:e.tagName,x:Math.round(e.getBoundingClientRect().x),y:Math.round(e.getBoundingClientRect().y),w:Math.round(e.getBoundingClientRect().width),h:Math.round(e.getBoundingClientRect().height)}))}})()");assert.equal(state.horizontalOverflow,false,style+' overflow');assert.equal(state.brokenImages,0);assert.ok(state.links.length>=1||state.openRoute);
   if(style==='default'){
    await until(()=>js("!!document.querySelector('.stellar-scene img')?.naturalWidth"))
    await pause(320)
    if(mode==='dark'){
      const view=()=>js("document.querySelector('.stellar-scene').dataset.view")
      assert.equal(await view(),'blackhole')
      report.stellarGPU=await js("!!document.querySelector('.stellar-scene canvas.ready')")
      for (const id of ['andromeda','carina','blackhole']){
        await js("document.querySelector('[aria-label=下一个星域]').click()")
        await until(async()=>await view()===id)
        await until(()=>js("!!document.querySelector('.stellar-scene img')?.naturalWidth"))
        await pause(880)
        fs.writeFileSync(path.join(profile,'star-'+id+'.png'),(await win.webContents.capturePage()).toPNG())
      }
      if(await js("!!document.querySelector('[aria-label=暂停星空]')")){
        await js("document.querySelector('[aria-label=暂停星空]').click()")
        await until(()=>js("!!document.querySelector('[aria-label=播放星空]')"))
        await js("document.querySelector('[aria-label=播放星空]').click()")
      }
    }
   }
   if(style==='liquid-glass'){
    const highlights=await js("[...document.querySelectorAll('.fluid-light')].map(light=>{const parent=light.closest('.glass-optical-surface'),glass=parent?.parentElement;return{parentIsGlass:Boolean(glass?.classList.contains('liquid-glass')),belowText:parseFloat(getComputedStyle(parent).zIndex)<parseFloat(getComputedStyle(glass.querySelector('.liquid-glass-content')).zIndex),width:light.offsetWidth,height:light.offsetHeight,parentWidth:parent.clientWidth,parentHeight:parent.clientHeight,radius:parseFloat(getComputedStyle(light).borderTopLeftRadius),overText:Boolean(light.closest('.liquid-glass-content'))}})");
    assert.ok(highlights.length>=4);for(const item of highlights){assert.ok(item.parentIsGlass&&item.belowText&&!item.overText,'highlight must remain inside the glass surface and below text');assert.ok(Math.abs(item.width-item.parentWidth)<=1&&Math.abs(item.height-item.parentHeight)<=1);assert.ok(item.radius>=20)}
    state.glassHighlights=highlights;
   }
   if(style==='coast'){
    for(let index=0;index<6;index++){
     await js(`document.querySelectorAll('.coast-destinations button')[${index}].click()`);
     await until(()=>js(`document.querySelectorAll('.coast-destinations button')[${index}].getAttribute('aria-pressed')==='true'`));
     assert.equal(await js("document.querySelectorAll('.coast-destinations [aria-pressed=true]').length"),1);
     assert.equal(await js("document.querySelector('.coast-detail h2').textContent"),await js(`document.querySelectorAll('.coast-destinations button span')[${index}].textContent`));
    }
    await js("document.querySelector('.coast-destinations button').click()");await pause(50);
   }
   const file=`start-${style}-${mode}-${width}.png`;fs.writeFileSync(path.join(profile,file),(await win.webContents.capturePage()).toPNG());report.pages.push({style,mode,width,height,file,...state});
   const destination=state.openRoute?'#'+state.openRoute:state.links.find(h=>h.startsWith('#/')&&!['#/home','#/settings'].includes(h));assert.ok(destination);await js(state.openRoute?"document.querySelector('[data-start-layout] .task-open').click()":`document.querySelector('[data-start-layout] a[href="${destination}"]').click()`);await until(()=>js(`location.hash===${JSON.stringify(destination)}`));
  }
 }
 const {ipcMain,nativeImage}=require('electron'),crypto=require('node:crypto'),write=require('./rebuild-synthetic-writer.cjs');
 const token='7'.repeat(32),table='Msg_'+crypto.createHash('md5').update('friend').digest('hex'),imagePath=path.join(profile,'retry-fixture.png');
 const valid=nativeImage.createFromBitmap(Buffer.alloc(4*4*4,200),{width:4,height:4}).toPNG();fs.writeFileSync(imagePath,valid.subarray(0,16));let decryptCalls=0,forcedCalls=0;
 ipcMain.removeHandler('image:decrypt');ipcMain.handle('image:decrypt',(_event,payload)=>{decryptCalls++;if(payload.force){forcedCalls++;fs.writeFileSync(imagePath,valid)}return{success:true,localPath:imagePath}});
 write(profile,'message/message_1.db',`INSERT INTO "${table}"(local_id,local_type,create_time,real_sender_id,message_content) VALUES(77,3,104,2,'<msg><img md5="${token}"/></msg>');`);
 await js("location.hash='/chat'");await until(()=>js("Boolean([...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')))"));await js("[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')).click()");await until(()=>js("Boolean(document.querySelector('.image-message.ready'))"));assert.equal(decryptCalls,2);assert.equal(forcedCalls,1);assert.ok(await js("document.querySelector('.image-message').src.includes('_ooo_retry=')"));
 await js("document.querySelector('.image-message').dispatchEvent(new Event('error',{bubbles:true}))");await pause(350);assert.equal(decryptCalls,2,'a failed retry must not create an infinite request loop');report.imageRetry={corruptCachedImageRecovered:true,requests:decryptCalls,automaticRetries:forcedCalls,browserCacheBypassed:true,repeatFailuresBounded:true};
 report.passed=true;
 }catch(error){report.error=String(error);if(win&&!win.isDestroyed())fs.writeFileSync(path.join(profile,'home-failure.png'),(await win.webContents.capturePage()).toPNG())}finally{fs.writeFileSync(path.join(profile,'home-test-result.json'),JSON.stringify(report,null,2));app.exit(report.passed?0:1)}
}
