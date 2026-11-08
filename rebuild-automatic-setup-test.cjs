// Full wizard automation through the app's own IPC. No keyboard/mouse input.
module.exports=async({app,profile,keepOpen=false})=>{
 const {BrowserWindow}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');const report={passed:false,manualInputs:0,desktopInputEvents:0};
 const pause=ms=>new Promise(r=>setTimeout(r,ms)),deadline=Date.now()+210000;let win;
 const until=async fn=>{while(Date.now()<deadline){const value=await fn();if(value)return value;await pause(200)}throw Error('wizard timeout')};
 try{await app.whenReady();win=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html')&&!w.webContents.isLoadingMainFrame()));const before=await win.webContents.executeJavaScript("Promise.all(['authEnabled','authUseHello','cachePath'].map(k=>window.electronAPI.config.get(k)))");
 await win.webContents.executeJavaScript("window.electronAPI.window.openOnboardingWindow({mode:'add-account'})");
 const wizard=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/onboarding-window')&&!w.webContents.isLoadingMainFrame()));
 await until(()=>wizard.isDestroyed()?false:wizard.webContents.executeJavaScript("Boolean(document.querySelector('.automatic-setup-panel'))"));
 assert.equal(await wizard.webContents.executeJavaScript("document.querySelector('.automatic-setup-panel').textContent.includes('无需填写')"),true);
 await until(()=>wizard.isDestroyed());
 win=await until(()=>BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html')&&!w.webContents.isLoadingMainFrame()));
 const result=await win.webContents.executeJavaScript("(async()=>{const api=window.electronAPI,connected=await api.chat.connect();if(!connected.success)return{connected:false};const sessions=await api.chat.getSessions();return{connected:true,sessions:sessions.sessions?.length||0,done:await api.config.get('onboardingDone'),imageKeySaved:!!(await api.config.get('imageAesKey')),preferences:await Promise.all(['authEnabled','authUseHello','cachePath'].map(k=>api.config.get(k)))}})()");
 assert.equal(result.connected,true);assert.equal(result.done,true);assert.ok(result.sessions>0);assert.equal(result.imageKeySaved,true);assert.deepEqual(result.preferences,before);
 Object.assign(report,{passed:true,wizardClosedAutomatically:true,connectionEstablished:true,sessions:result.sessions,imageKeyVerifiedAndSaved:true,securityAndCachePreserved:true});
 }catch{report.error='自动引导集成验证未通过'}finally{fs.writeFileSync(path.join(profile,'automatic-setup-result.json'),JSON.stringify(report,null,2));if(!keepOpen||!report.passed)app.exit(report.passed?0:1)}
}
