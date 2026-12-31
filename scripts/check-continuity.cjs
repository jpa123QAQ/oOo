// Synthetic files and subprocesses only. No real accounts or model requests.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const path = require('node:path')
const { EventEmitter } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')

function service(name, mocks, context={}) {
  const js=buildSync({entryPoints:[path.resolve(__dirname,'../electron/services/'+name+'.ts')],
    platform:'node',bundle:true,format:'cjs',write:false,external:[...Object.keys(mocks),'zod']}).outputFiles[0].text
  const instance={exports:{}}
  new Function('module','exports','require',...Object.keys(context),js)(
    instance,instance.exports,id=>mocks[id]??require(id),...Object.values(context))
  return instance.exports
}

const id='a'.repeat(64), first={role:'self',text:'合成输入'}, reply={role:'simulation',text:'合成回复'}
async function stateFixture(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ooo-clone-test-'))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const file=path.join(dir,'clone-state',id+'.bin')
  const safeStorage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'fake',
    encryptString:text=>Buffer.from('fixture '+text),
    decryptString:bytes=>{if(!bytes.toString().startsWith('fixture '))throw Error('fake read error');return bytes.toString().slice(8)}}
  const s=service('cloneStateStore',{electron:{safeStorage,app:{getPath:()=>dir}}})
  return {file,safeStorage,read:()=>s.loadCloneState(id),
    write:(change,active=()=>true)=>s.updateCloneState(id,change,active)}
}
test('a temporary read error does not destroy the previous clone archive',async t=>{
  const f=await stateFixture(t)
  assert.equal(await f.write({append:[first,reply]}),true)
  const prior=await fs.readFile(f.file)
  const real=f.safeStorage.decryptString
  f.safeStorage.decryptString=()=>{throw Error('temporarily unavailable')}
  assert.equal(await f.write({append:[first]}),false)
  assert.equal(await f.write({clearTurns:true}),false)
  assert.deepEqual(await fs.readFile(f.file),prior)
  assert.ok((await f.read()).warning)
  f.safeStorage.decryptString=real
  assert.deepEqual((await f.read()).turns,[first,reply])
})
test('damaged files, unfamiliar versions and invalid entries are never silently replaced',async t=>{
  const f=await stateFixture(t)
  await f.write({append:[first]})
  assert.equal(await f.write({append:[{role:'self',text:' '}]}),false)
  assert.deepEqual((await f.read()).turns,[first])
  for (const data of ['bad','fixture {','fixture {"version":99,"turns":[]}']){
    await fs.writeFile(f.file,data)
    assert.ok((await f.read()).warning)
    assert.equal(await f.write({append:[first]}),false)
    assert.equal(await fs.readFile(f.file,'utf8'),data)
  }
})
test('parallel clone saves preserve sequence across cancellation and clear',async t=>{
  const f=await stateFixture(t)
  const results=await Promise.all(Array.from({length:50},(_,n)=>f.write({append:[{...first,text:String(n)}]},()=>n%4!==0)))
  const stored=await f.read()
  assert.equal(stored.turns.length,37)
  assert.deepEqual(stored.turns.map(x=>Number(x.text)),results.flatMap((ok,i)=>ok?[i]:[]))
  await Promise.all([f.write({append:[first]}),f.write({clearTurns:true}),f.write({append:[reply]})])
  assert.deepEqual((await f.read()).turns,[reply])
  f.safeStorage.isEncryptionAvailable=()=>false
  assert.equal(await f.write({clearTurns:true}),false)
  assert.ok((await f.read()).warning)
})
function music(){
  let now=100000, job
  const children=[],tracks=[],config={notificationStyle:'island'}
  const api=service('islandMusic',{
    electron:{app:{isPackaged:true}},'./config':{ConfigService:{getInstance:()=>({getNotificationSettings:()=>config})}},
    '../windows/notificationWindow':{updateIslandSong:v=>tracks.push(v)},
    'node:child_process':{spawn(){
      const proc=Object.assign(new EventEmitter(),{stdout:Object.assign(new EventEmitter(),{setEncoding(){}}),
        stderr:{resume(){}},stdin:Object.assign(new EventEmitter(),{end(){}}),
        kill(){proc.ended=true;proc.emit('close')}})
      children.push(proc)
      return proc
    }}
  },{process:{platform:'win32',resourcesPath:'fixture',env:{}},Date:{now:()=>now},
     setTimeout:(fn,delay)=>job={fn,delay,unref(){}},clearTimeout:j=>{if(j===job)job=null}})
  return {children,api,config,tracks,advance(ms){now+=ms},retry(){const old=job;job=null;old?.fn();return old?.delay}}
}
test('an island helper that ran successfully for a minute earns a fresh restart budget',()=>{
  const m=music()
  m.api.syncIslandMusic()
  for(let i=0;i<8;i++){
    const child=m.children.at(-1)
    m.advance(61000)
    child.stdout.emit('data','{"title":"fixture","titleOnly":true}\n')
    child.emit('close')
    assert.equal(m.retry(),5000)
    assert.equal(m.children.length,i+2)
  }
  m.api.stopIslandMusic()
})
test('fast music helper failures are bounded, stopping cleanup is idempotent and settings can reenable',()=>{
  const m=music()
  m.api.syncIslandMusic()
  for(const delay of [5000,10000,undefined]){
    const child=m.children.at(-1)
    child.emit('error',new Error('test'))
    child.emit('close')
    assert.equal(m.retry(),delay)
  }
  m.api.syncIslandMusic()
  assert.equal(m.children.length,3)
  m.config.notificationIslandMusic=false;m.api.syncIslandMusic()
  m.config.notificationIslandMusic=true;m.api.syncIslandMusic()
  assert.equal(m.children.length,4)
  const child=m.children.at(-1)
  child.stdout.emit('data','{"title":"synthe')
  child.stdout.emit('data','tic","rate":25,"cover":"not a cover"}\n')
  assert.equal(m.tracks.at(-1).title,'synthetic')
  assert.equal(m.tracks.at(-1).rate,8)
  assert.equal(m.tracks.at(-1).cover,'')
  m.api.stopIslandMusic()
  child.stdout.emit('data','{"title":"stale"}\n')
  assert.equal(m.tracks.at(-1),null)
  assert.equal(m.retry(),undefined)
})

const reports=service('reportImages',{})
const png='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
async function reportFixture(t,dual=false){
  const baseDir=await fs.mkdtemp(path.join(os.tmpdir(),'ooo-reports-'))
  t.after(()=>fs.rm(baseDir,{recursive:true,force:true}))
  return {baseDir, folderName:dual?'历史以来双人报告_分页面':'2026年度报告_分页面',
    images:Array.from({length:dual?9:11},(_,i)=>({name:'P'+String(i).padStart(2,'0')+'_TEST.png',dataUrl:png}))}
}
test('concurrent annual exports isolate new sets and never overwrite old sets',async t=>{
  const job=await reportFixture(t)
  const old=path.join(job.baseDir,job.folderName)
  await fs.mkdir(old)
  const dirs=await Promise.all(Array.from({length:6},()=>reports.exportReportImages(job)))
  assert.equal(new Set(dirs).size,6)
  for (const d of dirs) assert.deepEqual((await fs.readdir(d)).sort(),job.images.map(i=>i.name))
  assert.deepEqual(await fs.readdir(old),[])
})
test('an incomplete last frame rolls back the partial dual report, a valid retry succeeds',async t=>{
  const job=await reportFixture(t,true)
  job.images.at(-1).dataUrl=png.slice(0,-16)
  await assert.rejects(reports.exportReportImages(job))
  assert.deepEqual(await fs.readdir(job.baseDir),[])
  job.images.at(-1).dataUrl=png
  const dir=await reports.exportReportImages(job)
  assert.equal((await fs.readdir(dir)).length,9)
})
test('missing pages, out of order names, malformed and nested output are all rejected',async t=>{
  const job=await reportFixture(t)
  await assert.rejects(reports.exportReportImages({...job,images:job.images.slice(1)}))
  await assert.rejects(reports.exportReportImages({...job,folderName:'reports/group'}))
  for(const invalid of [{name:'folder/name.png'},{name:'P01_TEST.png'},{dataUrl:''},{dataUrl:'data:image/png;base64,AA=='}]){
    const images=[{...job.images[0],...invalid},...job.images.slice(1)]
    await assert.rejects(reports.exportReportImages({...job,images}))
  }
  assert.deepEqual(await fs.readdir(job.baseDir),[])
})
function reportWindow(fn){
  let count=0,url='report'
  const page={getURL:()=>url,isDestroyed:()=>false,capturePage:()=>fn(++count,()=>{url='other'})}
  return {win:{isDestroyed:()=>false,webContents:page},count:()=>count}
}
test('compositor transient error and empty capture are retried, first good frame wins',async()=>{
  const image={isEmpty:()=>false}
  const f=reportWindow(n=>{if(n===1)throw Error('UnknownVizError');return n===2?{isEmpty:()=>true}:image})
  assert.equal(await reports.captureReportFrame(f.win),image)
  assert.equal(f.count(),3)
})
test('a different view cannot be returned as the previous report',async()=>{
  const f=reportWindow((n,navigate)=>{navigate();return {isEmpty:()=>false}})
  await assert.rejects(reports.captureReportFrame(f.win),/窗口已切换/)
  assert.equal(f.count(),1)
})
test('compositor retries stop at three frames and unrelated failures do not retry',async()=>{
  const f=reportWindow(()=>{throw Error('UnknownVizError')})
  await assert.rejects(reports.captureReportFrame(f.win))
  assert.equal(f.count(),3)
  const other=reportWindow(()=>{throw Error('cancelled')})
  await assert.rejects(reports.captureReportFrame(other.win),/cancelled/)
  assert.equal(other.count(),1)
})
