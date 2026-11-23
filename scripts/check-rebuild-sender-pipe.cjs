const {test}=require('node:test'), assert=require('node:assert/strict'), {EventEmitter}=require('node:events')
const {buildSync}=require('esbuild'), Module=require('node:module'), path=require('node:path')
const file=path.resolve(__dirname,'../electron/services/wechatSender.ts'),moduleUnderTest=new Module(file,module)
moduleUnderTest.filename=file;moduleUnderTest.paths=module.paths
moduleUnderTest._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file)
const {createWeChatSenderPipe}=moduleUnderTest.exports
function fixture(){
  const child=new EventEmitter(), timers=new Map(), writes=[], grants=[]
  let now=0,next=0,stops=0,focus=0,released=0
  child.pid=123;child.exitCode=null;child.stdin=new EventEmitter();child.stdout=new EventEmitter();child.stderr={resume(){}}
  child.stdout.setEncoding=()=>{}
  child.stdin.write=(line,done)=>{writes.push(JSON.parse(line));done?.();return true}
  const api=createWeChatSenderPipe(child,{
    schedule(fn,delay){const id={id:++next};timers.set(id,{at:now+delay,fn});return id},cancel(id){timers.delete(id)},
    grantForeground(pid){grants.push(pid);return true},acquireFocus(){focus++;return{window:'999',release(){released++}}},stopChild(){stops++}
  })
  return{api,child,writes,grants,timers,stats:()=>({stops,focus,released}),
    ready(){child.stdout.emit('data','{"ready":true,"processId":77}\n')},
    reply(input={success:true}){child.stdout.emit('data',JSON.stringify({id:writes.at(-1).id,...input})+'\n')},
    advance(ms){const end=now+ms;while(true){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn()}now=end}
  }
}
test('helper startup is bounded and queued unsent text is never reported as uncertain',async()=>{
  const t=fixture(),send=t.api.request('send','synthetic');assert.equal(t.writes.length,0)
  t.advance(20000);const result=await send
  assert.equal(result.disconnected,true);assert.equal(result.uncertain,false)
  assert.equal(t.stats().focus,0);assert.equal(t.stats().stops,1);assert.equal(t.timers.size,0)
})
test('only the ready worker receives foreground selection permission',async()=>{
  const t=fixture(),connect=t.api.request('connect','合成会话',{allowSelection:true});t.ready()
  assert.deepEqual(t.grants,[77]);assert.equal(t.writes[0].allowSelection,true)
  t.reply({success:true,processId:77});assert.equal((await connect).success,true)
  t.api.close();assert.equal(t.timers.size,0)
})
test('automatic discovery never requests foreground selection permission', async () => {
  const t = fixture(), connect = t.api.request('connect', '合成会话')
  t.ready()
  assert.deepEqual(t.grants, [])
  assert.equal(t.writes[0].allowSelection, false)
  t.reply({success: false, reason: 'controls-unavailable', error: '微信未提供发送控件'})
  assert.equal((await connect).reason, 'controls-unavailable')
  t.api.close()
})
test('a background connection can restore a minimized window without foreground permission', async () => {
  const t = fixture(), connect = t.api.request('connect', '合成会话', {prepareBackground: true})
  t.ready()
  assert.deepEqual(t.grants, [])
  assert.deepEqual(t.writes[0], {id: 1, method: 'connect', chat: '合成会话', allowSelection: false, prepareBackground: true})
  t.reply({success: true, foregroundPreserved: true})
  assert.equal((await connect).foregroundPreserved, true)
  t.api.close()
})
test('duplicate heartbeats share one native request and send gets its own full deadline',async()=>{
  const t=fixture();t.ready();const a=t.api.request('status',''),b=t.api.request('status','')
  assert.equal(a,b);t.advance(19000);const send=t.api.request('send','synthetic')
  assert.equal(t.writes.length,1);assert.equal(t.stats().focus,0)
  t.reply();assert.equal((await a).success,true)
  assert.equal(t.writes.length,2);assert.equal(t.writes[1].method,'send');assert.equal(t.stats().focus,1)
  t.advance(19000);assert.equal(t.stats().stops,0)
  t.reply({success:true,foregroundPreserved:true});assert.equal((await send).foregroundPreserved,true)
  assert.equal(t.stats().released,1);t.api.close();assert.equal(t.stats().released,1)
})
test('a heartbeat timeout cannot dispatch or mislabel a queued send',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.advance(20000);assert.equal((await status).disconnected,true)
  const result=await send;assert.equal(result.uncertain,false);assert.equal(result.disconnected,true)
  assert.equal(t.writes.length,1);assert.equal(t.stats().focus,0)
})
test('a soft heartbeat failure cancels waiting input and allows read-only recovery',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.reply({success:false,reason:'controls-unavailable',error:'temporary window rebuild'})
  assert.equal((await status).success,false);const result=await send
  assert.equal(result.recovering,true);assert.equal(result.uncertain,false);assert.equal(t.writes.length,1)
  assert.equal(result.reason,'controls-unavailable')
  const probe=t.api.request('status','');t.reply();assert.equal((await probe).success,true)
  assert.equal(t.writes.length,2,'recovery must not replay the cancelled text');t.api.close()
})
test('a native disconnection stops before queued text is written',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.reply({success:false,disconnected:true})
  assert.equal((await status).disconnected,true);assert.equal((await send).uncertain,false)
  assert.equal(t.writes.length,1);assert.equal(t.stats().stops,1)
})
test('a dispatched send timeout is uncertain and is never automatically repeated',async()=>{
  const t=fixture();t.ready();const send=t.api.request('send','synthetic');t.advance(20000)
  assert.equal((await send).uncertain,true);assert.equal(t.stats().released,1)
  assert.equal((await t.api.request('send','synthetic')).disconnected,true)
  assert.equal(t.writes.length,1);t.api.close();assert.equal(t.stats().released,1)
})
test('out-of-order responses cannot confirm an unsent message',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.child.stdout.emit('data','{"id":2,"success":true}\n')
  assert.equal((await status).success,false);assert.equal((await send).uncertain,false)
  assert.equal(t.writes.length,1);assert.equal(t.stats().stops,1)
})
test('closing a connection releases one active focus guard and cancels queued work',async()=>{
  const t=fixture();t.ready();const send=t.api.request('send','synthetic'),status=t.api.request('status','')
  t.api.close();t.api.close()
  assert.equal((await send).uncertain,true);assert.equal((await status).disconnected,true)
  assert.equal(t.stats().released,1);assert.equal(t.stats().stops,1);assert.equal(t.timers.size,0)
})
test('partial ready lines are buffered and a replaced worker identity fails closed',async()=>{
  const t=fixture(),connect=t.api.request('connect','合成会话')
  t.child.stdout.emit('data','{"ready":tr');assert.equal(t.writes.length,0)
  t.child.stdout.emit('data','ue,"processId":77}\n');assert.equal(t.writes.length,1)
  t.reply({success:true,processId:88});assert.equal((await connect).success,false);assert.equal(t.stats().stops,1)
})
