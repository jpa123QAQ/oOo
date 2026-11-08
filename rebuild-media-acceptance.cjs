// Local-account media acceptance. Uses a configuration copy and an isolated cache.
// No content, paths, keys or account identifiers are included in the report.
module.exports=async({app,profile})=>{
 const fs=require('node:fs'),path=require('node:path'),{BrowserWindow}=require('electron');let win;
 const report={passed:false,sourceReadOnly:true,desktopActions:0,messagesSent:0,sampled:0,decoded:0,displayed:0,notCached:0,failures:[]};
 const deadline=setTimeout(()=>{report.error='media acceptance timeout';finish(1)},240000);
 function finish(code){clearTimeout(deadline);fs.writeFileSync(path.join(profile,'local-media-result.json'),JSON.stringify(report,null,2));app.exit(code)}
 try{
  await app.whenReady();await new Promise(r=>setTimeout(r,1000));
  win=new BrowserWindow({show:false,width:1000,height:700,webPreferences:{offscreen:true,preload:path.join(app.getAppPath(),'dist-electron/preload.js'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  await win.loadFile(path.join(app.getAppPath(),'dist/index.html'));
  const result=await win.webContents.executeJavaScript(`(async()=>{
   const api=window.electronAPI,connection=await api.chat.connect();if(!connection.success)return {error:'database connection failed'};
   const status=await api.chat.getBackendStatus();if(!status.sourceReadOnly)return {error:'read-only backend required'};
   const state={sampled:0,decoded:0,displayed:0,notCached:0,failures:[]};
   const display=value=>new Promise(resolve=>{const image=new Image(),timer=setTimeout(()=>resolve(false),5000);image.onload=()=>{clearTimeout(timer);resolve(image.naturalWidth>0&&image.naturalHeight>0)};image.onerror=()=>{clearTimeout(timer);resolve(false)};image.src=value});
   const sessions=await api.chat.getSessions();for(const session of sessions.sessions.filter(s=>s.username&&!s.username.startsWith('gh_')).slice(0,18)){
    const messages=await api.chat.getMessages(session.username,0,180);
    for(const m of (messages.messages||[]).filter(m=>m.localType===3&&(m.imageMd5||m.imageDatName))){
     state.sampled++;const payload={sessionId:session.username,imageMd5:m.imageMd5,imageDatName:m.imageDatName,createTime:m.createTime,preferFilePath:true,hardlinkOnly:true};
     const image=await api.image.decrypt(payload);
     if(!image.success){if(image.failureKind==='not_found')state.notCached++;else state.failures.push({sample:state.sampled,stage:'decrypt'});}
     else{state.decoded++;const src=/^(file:|data:)/.test(image.localPath)?image.localPath:encodeURI('file:///'+image.localPath.split(String.fromCharCode(92)).join('/'));if(await display(src))state.displayed++;else state.failures.push({sample:state.sampled,stage:'browser-decode'});}
     if(state.sampled>=40)break;
    }if(state.sampled>=40)break;
   }return state;
  })()`);
  Object.assign(report,result);report.passed=!result.error&&result.decoded>0&&result.failures.length===0&&result.displayed===result.decoded;
 }catch{report.error='local media acceptance failed'}finally{finish(report.passed?0:1)}
}
