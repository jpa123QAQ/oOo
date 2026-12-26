// Local synthetic fixtures only. No desktop interaction, network or real chat data.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const path=require('node:path'), fs=require('node:fs'),os=require('node:os')
const {DatabaseSync}=require('node:sqlite')
const {buildSync,transformSync}=require('esbuild')
const source=name=>path.join(__dirname,'../electron/services',name+'.ts')
function load(name, stubs={}) {
  const code=buildSync({entryPoints:[source(name)],platform:'node',bundle:true,format:'cjs',
    external:Object.keys(stubs),write:false}).outputFiles[0].text
  const m={exports:{}}
  new Function('module','require',code)(m,n=>Object.hasOwn(stubs,n)?stubs[n]:require(n))
  return m.exports
}
const {WeChatSendCoordinator}=load('wechatSender')
const {OpenWcdbCore}=load('openWcdbCore')
const tick=()=>new Promise(resolve=>setImmediate(resolve))

function warming(){
 let account='A', finish, opens=0, closes=0, reads=0
 const names=[{username:'friend',displayName:'合成联系人'}]
 const calls=[]
 const coordinator=new WeChatSendCoordinator({
  scope:()=>account,sessions:async()=>{reads++;return names},
  open(){
   const id=++opens
   return {close(){closes++},request:async(method,value,opts)=>{
    calls.push([id,method,value,opts?.allowSelection])
    if(calls.length===1)return new Promise(resolve=>{finish=resolve})
    return {success:true,mode:'direct'}
   }}
  }
 })
 const probe=coordinator.connect(1,'friend',{allowSelection:false})
 return {coordinator,names,probe,calls,finish:res=>finish(res),counts:()=>[opens,closes,reads],switch:()=>{account='B'},
  connect:()=>coordinator.connect(1,'friend',{allowSelection:true})}
}
test('fast Enter adopts one in-flight probe after a fresh name check and never submits twice',async()=>{
 const w=warming();await tick()
 const action=w.connect()
 w.finish({success:true,mode:'direct'})
 const r=await action
 assert.equal((await w.probe).success,false)
 assert.equal(r.success,true)
 assert.deepEqual(w.counts(),[1,0,2])
 assert.deepEqual(w.calls,[[1,'connect','合成联系人',false]])
 const input={session:'friend',token:r.token,requestId:'one-action',text:'demo'}
 assert.equal((await w.coordinator.send(1,input)).success,true)
 assert.equal((await w.coordinator.send(1,input)).success,false)
 assert.equal(w.calls.length,2)
 w.coordinator.close()
})
test('changed recipient, non-direct or unsuccessful probes require fresh active verification',async()=>{
 for(const k of ['renamed','draft','window','fail']){
  const w=warming();await tick()
  if(k==='renamed')w.names[0].displayName='改名'
  const action=w.connect()
  w.finish({success:k!=='fail',mode:k==='renamed'?'direct':k})
  assert((await action).success)
  assert.deepEqual(w.calls[1],[1,'connect',w.names[0].displayName,true])
  w.coordinator.close()
 }
})
test('superseded, same-name and cross-account probes cannot become valid tokens',async()=>{
 for(const k of ['disconnect','switch','duplicate']){
  const w=warming();await tick()
  if(k==='duplicate')w.names.push({username:'other',displayName:'合成联系人'})
  const action=w.connect()
  await tick()
  if(k==='disconnect')w.coordinator.disconnect(1)
  if(k==='switch')w.switch()
  w.finish({success:true,mode:'direct'})
  assert.equal((await action).success,false)
  assert.equal((await w.probe).success,false)
  assert.deepEqual(w.counts(),[1,1,2])
  assert.equal(w.calls.length,1)
  w.coordinator.close()
 }
})
test('stalled warmup is replaced once and its late result is discarded',async()=>{
 const w=warming();await tick()
 const r=await w.connect()
 assert.ok(r.token)
 w.finish({success:true,mode:'direct'})
 assert.equal((await w.probe).success,false)
 assert.deepEqual(w.counts(),[2,1,2])
 assert.equal((await w.coordinator.status(1,{session:'friend',token:r.token})).success,true)
 w.coordinator.close()
})
test('directory reads only identity fields and always observes fresh rows',async()=>{
 const db=new DatabaseSync(':memory:')
 try{
  db.exec("CREATE TABLE SessionTable(user_name TEXT,localType INTEGER,summary TEXT); CREATE TABLE contact(username TEXT,remark TEXT,nick_name TEXT,alias TEXT,avatar BLOB);INSERT INTO SessionTable VALUES('friend',1,'secret');INSERT INTO contact VALUES('friend','test','name','alias',X'01');")
  const core=Object.create(OpenWcdbCore.prototype)
  core.database=()=>db
  core.pick=k=>k
  const first=await core.getSenderDirectory()
  assert.deepEqual(first.sessions,[{user_name:'friend',localType:1}])
  assert.deepEqual(first.contacts,[{username:'friend',remark:'test',nick_name:'name',alias:'alias'}])
  db.exec("INSERT INTO SessionTable VALUES('other',1,'unread')")
  assert.equal((await core.getSenderDirectory()).sessions.length,2)
  db.exec("DROP TABLE contact")
  await assert.rejects(core.getSenderDirectory())
 }finally{db.close()}
})
function chatFixture(api) {
 const compiled=transformSync(fs.readFileSync(source('chatService'),'utf8').replace('export const chatService = new ChatService()','export {ChatService}'),{loader:'ts',format:'cjs',target:'node24'}).code
 const m={exports:{}}
 new Function('module','require','__filename','__dirname',compiled)(m,
  n=>n==='./wcdbService'?{wcdbService:api}:n.startsWith('.')||n==='electron'?{}:require(n),source('chatService'),path.dirname(source('chatService')))
 const service=Object.create(m.exports.ChatService.prototype)
 return Object.assign(service,{configService:{get:()=>''},avatarCache:new Map([['friend',{displayName:'Demo'}]]),
  ensureConnected:async()=>({success:true}),getCacheAccountScope:()=> 'A',accountCacheEpoch:1,isAccountCacheContextCurrent:(s,e)=>s==='A'&&e===service.accountCacheEpoch})
}
test('lookup includes synthetic account rows, filters placeholders and checks epoch',async()=>{
 const records={success:true,sessions:[{username:'friend'},{username:'@placeholder'},{talker_id:'x@openim'}],
  contacts:[{username:'gh_123',nick_name:'Demo'},{username:'x@openim',local_type:5}]}
 const api={getSenderDirectory:async()=>records}
 const service=chatFixture(api)
 const rows=await service.getSenderRecipients()
 assert.deepEqual(rows.map(r=>r.username),['friend','x@openim','gh_123'])
 assert.equal(rows.filter(r=>r.displayName==='Demo').length,2)
 api.getSenderDirectory=async()=>{service.accountCacheEpoch++;return records}
 await assert.rejects(service.getSenderRecipients(),/账号/)
})
function stats(root, getAggregateStats) {
 return load('analyticsService',{'./wcdbService':{wcdbService:{getAggregateStats}},
  electron:{app:{getPath:name=>path.join(root,name)}},
  './config':{ConfigService:class{get(){return root}getAccountDir(){return root}getMyAccountIdCleaned(){return 'mock'}}}
 }).analyticsService
}
test('first run persists statistics and a restart rejects stale or future files',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ooo-stats-'))
 try{
  let n=0
  const make=()=>stats(root,async()=>({success:true,data:{total:++n}}))
  const service=make()
  const file=service.getCacheFilePath()
  await service.getAggregateWithFallback(['a'])
  assert(fs.existsSync(file))
  assert.equal((await make().getAggregateWithFallback(['a'])).source,'file-cache')
  for(const offset of [-330000,60000]){
   const data=JSON.parse(fs.readFileSync(file,'utf8'))
   fs.writeFileSync(file,JSON.stringify({...data,updatedAt:Date.now()+offset}))
   assert.equal((await make().getAggregateWithFallback(['a'])).source,'dll')
  }
  assert.equal(n,3)
  await service.clearCache()
  assert(!fs.existsSync(file))
 } finally {fs.rmSync(root,{recursive:true,force:true})}
})
test('simultaneous date ranges keep their own cache key and result',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'ooo-stats-'))
 try{
  const service=stats(root,async(_,start)=>({success:true,data:{total:start}}))
  const saved=[]
  service.saveCacheToFile=async entry=>saved.push(entry)
  await Promise.all([11,22,33].map(n=>service.getAggregateWithFallback(['a'],n,50,undefined,true)))
  assert.equal(saved.length,3)
  for(const item of saved)assert.equal(item.key,service.buildAggregateCacheKey(['a'],item.data.total,50))
 }finally{fs.rmSync(root,{recursive:true,force:true})}
})

function mediaFixture(t) {
  const db=new DatabaseSync(':memory:')
  t.after(()=>db.close())
  db.exec("CREATE TABLE Name2Id(user_name TEXT); INSERT INTO Name2Id VALUES('first'),('second'); CREATE TABLE VoiceInfo_0(chat_name_id INTEGER,create_time INTEGER,msg_svr_id INTEGER,voice_data BLOB)")
  const add=db.prepare('INSERT INTO VoiceInfo_0 VALUES(?,?,?,?)')
  add.run(1,123,9007199254740993n,Buffer.from([1,18]))
  add.run(2,123,9007199254740992n,Buffer.from([9,11]))
  add.run(2,123,23,Buffer.from([23]))
  const core=Object.create(OpenWcdbCore.prototype)
  core.guard=()=>{}
  core.database=()=>db
  core.entries=[{source:'media_0.db'}]
  return {db,core}
}
test('snapshot audio matches exact 64-bit IDs and never borrows a simultaneous message from another chat',async t=>{
  const {core}=mediaFixture(t)
  assert.equal((await core.getVoiceData('first',123,[],0,'9007199254740993')).hex,'0112')
  assert.equal((await core.getVoiceData('first',123,['second'],0,'9007199254740992')).hex,undefined)
  assert.equal((await core.getVoiceData('second',123,[])).hex,undefined)
  assert.equal((await core.getVoiceData('missing',123,[])).hex,undefined)
  assert.equal((await core.getVoiceData("first' OR 1=1--",123,[])).hex,undefined)
})
test('batch voice lookup preserves original row indexes and rejects oversized batches',async t=>{
  const {core}=mediaFixture(t)
  const requests=[{session_id:'missing',create_time:123},{session_id:'first',create_time:123},{session_id:'second',create_time:123,svr_id:'23'}]
  assert.deepEqual((await core.getVoiceDataBatch(requests)).rows,[{index:1,hex:'0112'},{index:2,hex:'17'}])
  await assert.rejects(core.getVoiceDataBatch(new Array(129).fill(requests[0])))
  core.entries=[]
  assert.deepEqual((await core.getVoiceDataBatch(requests)).rows,[])
  assert.equal((await core.getVoiceData('first',123,[])).snapshot,true)
})
test('snapshot audio fails closed on conflicting shards, missing columns and large blobs',async t=>{
  const {core,db}=mediaFixture(t)
  db.exec("CREATE TABLE VoiceInfoOld(buf BLOB); CREATE TABLE VoiceInfo2(chatnameid INTEGER,createtime INTEGER,buf BLOB); INSERT INTO VoiceInfo2 VALUES(1,123,x'09'),(1,124,zeroblob(2097153))")
  assert.equal((await core.getVoiceData('first',123,[])).hex,undefined)
  assert.equal((await core.getVoiceData('first',124,[])).hex,undefined)
})

// Only public, in-memory SQLite fixtures are used here. Repeated times/IDs
// intentionally exercise the page boundaries and the per-shard sender IDs.
function makeMessageShards(parts=3) {
  const table='Msg_'+require('node:crypto').createHash('md5').update('example').digest('hex')
  const core=new OpenWcdbCore()
  core.guard=()=>{}
  core.database=entry=>entry.db
  core.myAccountId='sender-1'
  const items=[]
  core.entries=Array.from({length:parts},(_,part)=>{
    const db=new DatabaseSync(':memory:')
    const source='message_'+part+'.db'
    db.exec('CREATE TABLE Name2Id(user_name TEXT); CREATE TABLE '+table+'(local_id INTEGER PRIMARY KEY,create_time INTEGER,local_type INTEGER,real_sender_id INTEGER,message_content TEXT)')
    db.prepare('INSERT INTO Name2Id VALUES(?)').run('sender-'+part)
    const stmt=db.prepare('INSERT INTO '+table+' VALUES(?,?,?,1,?)')
    for(let i=0;i<23;i++) {
      const id=9007199254740992n+BigInt(i)
      const time=200+Math.floor(i/3)
      const token=part+':'+i
      stmt.run(id,time,1+i%2,token)
      items.push({part,id,time,token,type:1+i%2})
    }
    return {source,db}
  })
  const all=items.sort((a,b)=>a.time-b.time||Number(a.id-b.id)||a.part-b.part)
  return {core,table,all,close:()=>core.entries.forEach(e=>e.db.close())}
}
test('chat: a page decodes only the selected rows, with exact large IDs and per-shard identities',async t=>{
  for(const parts of [1,3]){
    const {core,all,close}=makeMessageShards(parts)
    t.after(close)
    const desc=all.slice().reverse()
    let decoded=0
    const map=core.messageRow.bind(core)
    core.messageRow=(...args)=>{decoded++;return map(...args)}
    for(const offset of [0,1,2,9,12,22,23,37,68,69,99]){
      decoded=0
      const rows=(await core.getMessages('example',7,offset)).messages
      const expected=desc.slice(offset,offset+7)
      assert.equal(decoded,expected.length)
      assert.deepEqual(rows.map(r=>r.message_content),expected.map(r=>r.token))
      rows.forEach((row,i)=>{
        assert.equal(row.sender_username,'sender-'+expected[i].part)
        assert.equal(row.computed_is_send,Number(expected[i].part===1))
        assert.equal(String(row.local_id),String(expected[i].id))
      })
    }
    const incoming=await core.getNewMessages('example',203,10)
    assert.deepEqual(incoming.messages.map(r=>r.message_content),all.filter(r=>r.time>=203).slice(0,10).map(r=>r.token))
    for(const asc of [false,true])for(const limit of [0,3,15])for(const offset of [0,8,29,59]){
      const rows=(await core.getMessagesByType('example',1,asc,limit,offset)).rows
      const sorted=(asc?all:desc).filter(r=>r.type===1)
      const expected=sorted.slice(offset,limit?offset+limit:undefined)
      assert.deepEqual(rows.map(r=>r.message_content),expected.map(r=>r.token))
    }
  }
})
test('chat: schema changes replace the table map and page cursors release their locks on early returns',async t=>{
  const {core,table,close}=makeMessageShards()
  t.after(close)
  assert.equal((await core.getMessages('example',1)).messages.length,1)
  const shard=core.entries[2].db
  shard.exec('ALTER TABLE '+table+' RENAME TO before_change')
  assert.equal((await core.getMessages('example',1)).messages[0].sender_username,'sender-1')
  shard.exec("UPDATE Name2Id SET user_name='updated';ALTER TABLE before_change RENAME TO "+table)
  assert.equal((await core.getMessages('example',1)).messages[0].sender_username,'updated')
  assert.deepEqual((await core.getMessages('none',3)).messages,[])
  await assert.rejects(core.getMessages('example',1,-1))
})

test('switch refresh: short deltas need no snapshot copy, dense timelines retain the cursor and same-second tie order',async()=>{
  const rows=[1,2,3,4].map(localId=>({createTime:42,localId,sortSeq:42,serverId:0}))
  let cursors=0,closed=0,profiles=0
  const api={
    getRecentCursorBatch:async(name,begin,batch)=>{
      assert.equal(name,'example')
      assert.equal(begin,41)
      assert.equal(batch,120)
      return {success:true,rows}
    },
    openMessageCursor:async()=>({success:true,cursor:++cursors}),
    fetchMessageBatch:async()=>({success:true,hasMore:false,rows}),
    closeMessageCursor:async()=>{closed++}
  }
  const chat=chatFixture(api)
  Object.assign(chat,{mapRowsToMessages:rows=>rows,normalizeMessageOrder:rows=>rows,
    repairEmojiMessages:async()=>{},enrichGroupMessageSenderProfiles:async()=>{profiles++}})
  const run=()=>chat.getNewMessages('example',41,2,rows[1])
  const small=await run()
  assert.deepEqual(small.messages,rows.slice(2))
  assert.equal(cursors,0)
  api.getRecentCursorBatch=async()=>({success:true,useCursor:true})
  assert.deepEqual(await run(),small)
  assert.equal(cursors,1)
  assert.equal(closed,1)
  assert.equal(profiles,2)
  api.getRecentCursorBatch=async()=>{chat.accountCacheEpoch++;return {success:true,rows}}
  assert.equal((await run()).success,false)
  assert.equal(profiles,2)
})

test('sender resolves fresh remarks before avatars, including names in alternate database layouts',async()=>{
 const records={success:true,sessions:[{username:'friend'},{usrname:'second'},{talkerid:'third'}],
  contacts:[{username:'friend',remark:'  新备注 ',nick_name:'旧昵称'},{user_name:'second',nickname:'小舟'},{username:'third',remark:' ',nickName:'花园'}]}
 const service=chatFixture({getSenderDirectory:async()=>records})
 const get=()=>service.getSenderRecipients()
 assert.deepEqual((await get()).map(r=>r.displayName),['新备注','小舟','花园'])
 records.contacts[0].remark='再次改名'
 assert.equal((await get())[0].displayName,'再次改名')
 records.contacts.push({username:'not-in-list',remark:'再次改名'})
 const rows=await get()
 assert.equal(rows.length,3)
 assert.equal(rows[0].ambiguous,true)
 assert.equal(rows[1].ambiguous,undefined)
 records.contacts.push({username:'second',nick_name:'other'})
 assert.equal((await get())[1].ambiguous,true)
})

test('sender refuses an inactive contact whose name collides after OCR removes a space',async()=>{
 const data={success:true,sessions:[{user_name:'friend',localType:1}],contacts:[
  {username:'friend',remark:'清风 小舟'}, {username:'another',remark:'清风小舟'}]}
 const svc=chatFixture({getSenderDirectory:async()=>data})
 assert.equal((await svc.getSenderRecipients())[0].ambiguous,true)
 data.contacts.pop()
 const [row]=await svc.getSenderRecipients()
 assert(!row.ambiguous)
 assert.equal(row.displayName,'清风 小舟')
})
