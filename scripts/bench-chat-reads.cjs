// Offline benchmark. Only generated in-memory SQLite tables, no account or desktop access.
const { DatabaseSync } = require('node:sqlite')
const { createHash } = require('node:crypto')
const { buildSync } = require('esbuild')
const path = require('node:path')
const assert = require('node:assert/strict')
const code = buildSync({entryPoints:[path.resolve(__dirname,'../electron/services/openWcdbCore.ts')],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text
const mod = {exports:{}}
new Function('module','require',code)(mod,require)
const {OpenWcdbCore} = mod.exports
const tableName = session => 'Msg_' + createHash('md5').update(session).digest('hex')
const core = new OpenWcdbCore()
core.guard=()=>{}
core.myAccountId='person-1'
core.entries=Array.from({length:4},(_,part)=>{
  const db=new DatabaseSync(':memory:')
  db.exec('BEGIN; CREATE TABLE Name2Id(user_name TEXT)')
  const users = db.prepare('INSERT INTO Name2Id VALUES(?)')
  for(let i=1;i<=128;i++)users.run('person-'+i)
  for(let i=0;i<500;i++)db.exec('CREATE TABLE '+tableName('other-'+i)+' (local_id INTEGER, create_time INTEGER)')
  for (const id of (part ? ['multi'] : ['single','multi'])) {
    const table=tableName(id)
    db.exec('CREATE TABLE '+table+' (local_id INTEGER PRIMARY KEY, create_time INTEGER, server_id INTEGER, real_sender_id INTEGER, message_content TEXT, packed_info_data BLOB); CREATE INDEX idx_'+table+' ON '+table+'(create_time,local_id)')
    const ins=db.prepare('INSERT INTO '+table+' VALUES(?,?,?,?,?,zeroblob(480))')
    for(let i=1;i<=3200;i++)ins.run(i,1700000000+(id==='single'?i:4*i+part),i+5000*part,1+(i%128),'合成聊天记录'+i)
  }
  db.exec('COMMIT')
  return {source:'message_'+part+'.db',db}
})
let reads=0, mapped=0
core.database=entry=>{reads++;return entry.db}
const original=core.messageRow
core.messageRow=function(...args){mapped++;return original.apply(core,args)}
async function bench(label,fn,verify,n=24){
  const times=[],views=[],opened=[]
  for (let i=0;i<n+4;i++){
    reads=0; mapped=0
    const start = performance.now()
    const result = await fn(i)
    const elapsed = performance.now()-start
    verify(result)
    if(i>=4){times.push(elapsed);views.push(mapped);opened.push(reads)}
  }
  const stat=(a,p)=>a.sort((a,b)=>a-b)[Math.ceil(p*a.length)-1]
  console.log(JSON.stringify({label,n,medianMs:+stat(times,.5).toFixed(3),p95Ms:+stat(times,.95).toFixed(3),rowsDecoded:stat(views,.5),dbLookups:stat(opened,.5)}))
}
;(async()=>{
  const page=expected=>r=>{assert.equal(r.messages.length,50); assert.equal(r.messages[0].create_time,expected); assert.ok(r.messages.every(m=>m.sender_username))}
  await bench('single-latest',()=>core.getMessages('single',50,0),page(1700003200))
  await bench('multi-latest',()=>core.getMessages('multi',50,0),page(1700012803))
  await bench('multi-incoming',()=>core.getNewMessages('multi',1700012460,50),page(1700012460))
  await bench('single-history-2000',()=>core.getMessages('single',50,2000),page(1700001200),12)
  await bench('multi-history-2000',()=>core.getMessages('multi',50,2000),page(1700010803),12)
  await bench('group-uncached-senders',()=>{for(const e of core.entries)e.senderNames=undefined;return core.getMessages('multi',50,0)},page(1700012803))
  await bench('100-table-lookups',()=>{let count=0;for(let i=0;i<100;i++)count+=core.messageTables('other-'+i).length;return count},n=>assert.equal(n,400),12)
})().finally(()=>{for(const e of core.entries)e.db.close()}).catch(e=>{console.error(e);process.exitCode=1})
