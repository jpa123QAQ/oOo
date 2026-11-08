// User-requested, headless database connection acceptance. No BrowserWindow or UI input.
module.exports=async({app,profile})=>{
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),{Worker}=require('node:worker_threads'),{safeStorage}=require('electron');
 const report={passed:false,scope:'本机配置副本的只读数据库连接检查',desktopActions:0,messagesSent:0,senderControlsVerified:false,checks:[]};let worker,sequence=0,identity;const pending=new Map();
 const call=(type,payload={})=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});worker.postMessage({id,type,payload,expectedIdentity:identity})});
 const timer=setTimeout(()=>{report.error='数据库检查超时';finish(1)},90000);
 function finish(code){clearTimeout(timer);fs.writeFileSync(path.join(profile,'live-db-test-result.json'),JSON.stringify(report,null,2));app.exit(code)}
 try{await app.whenReady();const cfg=JSON.parse(fs.readFileSync(path.join(profile,'WeFlow-config.json'),'utf8')),encoded=String(cfg.decryptKey||'');const secret=encoded.startsWith('safe:')?safeStorage.decryptString(Buffer.from(encoded.slice(5),'base64')):encoded;assert.ok(/^[a-f\d]{64}$/i.test(secret),'配置副本中没有可用的数据库密钥');
 let account=fs.existsSync(path.join(cfg.dbPath,'db_storage'))?cfg.dbPath:path.join(cfg.dbPath,cfg.myAccountId);
 if(!fs.existsSync(account)){const matches=fs.readdirSync(cfg.dbPath,{withFileTypes:true}).filter(d=>d.isDirectory()&&(d.name===cfg.myAccountId||d.name.replace(/_[a-z\d]{4}$/i,'')===cfg.myAccountId));assert.equal(matches.length,1);account=path.join(cfg.dbPath,matches[0].name)}
 account=fs.realpathSync(account);identity=(process.platform==='win32'?account.toLowerCase():account)+'\0'+crypto.createHash('sha256').update(secret.trim().toLowerCase()).digest('hex');
 worker=new Worker(path.join(app.getAppPath(),'dist-electron/wcdbWorker.js'));worker.on('error',error=>{for(const item of pending.values())item.reject(error);pending.clear()});worker.on('message',message=>{const item=pending.get(message.id);if(!item)return;pending.delete(message.id);message.error?item.reject(Error(message.error)):item.resolve(message.result)});
 await call('setPaths',{resourcesPath:path.join(process.resourcesPath,'resources'),userDataPath:profile});assert.equal(await call('open',{accountDir:account,hexKey:secret}),true,'数据库连接失败');report.checks.push('现有安全配置可连接数据库');
 const status=await call('getBackendStatus');assert.equal(status.sourceReadOnly,true);report.checks.push('源数据库保持只读');
 const result=await call('getSessions');assert.ok(result.success&&Array.isArray(result.sessions)&&result.sessions.length>0);report.sessionCount=result.sessions.length;report.checks.push('会话读取正常');
 const first=result.sessions.find(row=>row.username||row.user_name);const count=await call('getMessageCount',{sessionId:first.username||first.user_name});assert.equal(count.success,true);report.sampleMessageCount=count.count;report.checks.push('消息计数接口正常');
 assert.equal((await call('setMonitor')).success,true);assert.equal((await call('getBackendStatus')).realtime,true);report.checks.push('实时监听已启动');await call('close');report.passed=true;
 }catch(error){report.error=String(error).replace(/\b[a-f\d]{32,}\b/gi,'[隐藏]').replace(/[A-Z]:[\\/][^\n]+/gi,'[本地路径]').slice(0,300)}finally{await worker?.terminate();finish(report.passed?0:1)}
}
