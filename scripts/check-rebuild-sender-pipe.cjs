const {test}=require('node:test'), assert=require('node:assert/strict'), {EventEmitter}=require('node:events')
const {buildSync}=require('esbuild'), Module=require('node:module'), path=require('node:path')
const file=path.resolve(__dirname,'../electron/services/wechatSender.ts'),moduleUnderTest=new Module(file,module)
moduleUnderTest.filename=file;moduleUnderTest.paths=module.paths
moduleUnderTest._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file)
const {createWeChatSenderPipe}=moduleUnderTest.exports
function fixture(){
  const child=new EventEmitter(), timers=new Map(), writes=[]
  let now=0,next=0,stops=0
  child.pid=123;child.exitCode=null;child.stdin=new EventEmitter();child.stdout=new EventEmitter();child.stderr={resume(){}}
  child.stdout.setEncoding=()=>{}
  child.stdin.write=(line,done)=>{writes.push(JSON.parse(line));done?.();return true}
  const api=createWeChatSenderPipe(child,{
    schedule(fn,delay){const id={id:++next};timers.set(id,{at:now+delay,fn});return id},cancel(id){timers.delete(id)},
    stopChild(){stops++}
  })
  return{api,child,writes,timers,stats:()=>({stops}),
    ready(protocol=2){child.stdout.emit('data',JSON.stringify({ready:true,protocol,processId:77})+'\n')},
    reply(input={success:true}){child.stdout.emit('data',JSON.stringify({id:writes.at(-1).id,...input})+'\n')},
    advance(ms){const end=now+ms;while(true){const due=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;now=due[1].at;timers.delete(due[0]);due[1].fn()}now=end}
  }
}
test('helper startup is bounded and queued unsent text is never reported as uncertain',async()=>{
  const t=fixture(),send=t.api.request('send','synthetic');assert.equal(t.writes.length,0)
  t.advance(20000);const result=await send
  assert.equal(result.disconnected,true);assert.equal(result.uncertain,false)
  assert.equal(t.stats().stops,1);assert.equal(t.timers.size,0)
})
test('connection explicitly requests a background selection without activation fields', async()=>{
  const t=fixture(), connect=t.api.request('connect','合成会话',{allowSelection:true})
  t.ready()
  assert.deepEqual(t.writes, [{id:1,method:'connect',chat:'合成会话',allowSelection:true}])
  t.reply({success:true,processId:77})
  assert.equal((await connect).success,true)
  t.api.close()
})

test('background sends carry only the text and never request foreground permission', async()=>{
  const t=fixture(), send=t.api.request('send','合成文字')
  t.ready()
  assert.deepEqual(t.writes, [{id:1,method:'send',text:'合成文字'}])
  t.reply({success:true,processId:77,foregroundPreserved:true})
  assert.equal((await send).foregroundPreserved,true)
  t.api.close()
})

test('a detected window without composer controls carries a specific diagnostic', async()=>{
  const t=fixture(), connect=t.api.request('connect','合成会话',{allowSelection:true})
  t.ready()
  t.reply({success:false,mode:'window',reason:'composer-not-exposed',error:'当前微信未提供可后台操作的输入框和发送按钮。'})
  const result=await connect
  assert.equal(result.success,false)
  assert.equal(result.reason,'composer-not-exposed')
  assert.equal(result.mode,'window')
  assert.equal(result.uncertain,false)
  assert.deepEqual(t.writes.map(item=>item.method),['connect'])
  t.api.close()
})

test('a stale foreground helper fails the protocol check before it can receive a request', async()=>{
  const t=fixture(), connect=t.api.request('connect','合成会话',{allowSelection:true})
  t.ready(1)
  assert.equal((await connect).disconnected, true)
  assert.deepEqual(t.writes, [])
  t.api.close()
})
test('duplicate heartbeats share one native request and send gets its own full deadline',async()=>{
  const t=fixture();t.ready();const a=t.api.request('status',''),b=t.api.request('status','')
  assert.equal(a,b);t.advance(19000);const send=t.api.request('send','synthetic')
  assert.equal(t.writes.length,1)
  t.reply();assert.equal((await a).success,true)
  assert.equal(t.writes.length,2);assert.equal(t.writes[1].method,'send');assert.equal(t.writes[1].mayActivate,undefined)
  t.advance(19000);assert.equal(t.stats().stops,0)
  t.reply({success:true,foregroundPreserved:true});assert.equal((await send).foregroundPreserved,true)
  t.api.close()
})
test('a heartbeat timeout cannot dispatch or mislabel a queued send',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.advance(20000);assert.equal((await status).disconnected,true)
  const result=await send;assert.equal(result.uncertain,false);assert.equal(result.disconnected,true)
  assert.equal(t.writes.length,1)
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
  assert.equal((await send).uncertain,true)
  assert.equal((await t.api.request('send','synthetic')).disconnected,true)
  assert.equal(t.writes.length,1);t.api.close()
})
test('out-of-order responses cannot confirm an unsent message',async()=>{
  const t=fixture();t.ready();const status=t.api.request('status',''),send=t.api.request('send','synthetic')
  t.child.stdout.emit('data','{"id":2,"success":true}\n')
  assert.equal((await status).success,false);assert.equal((await send).uncertain,false)
  assert.equal(t.writes.length,1);assert.equal(t.stats().stops,1)
})
test('closing a connection resolves active and queued work exactly once',async()=>{
  const t=fixture();t.ready();const send=t.api.request('send','synthetic'),status=t.api.request('status','')
  t.api.close();t.api.close()
  assert.equal((await send).uncertain,true);assert.equal((await status).disconnected,true)
  assert.equal(t.stats().stops,1);assert.equal(t.timers.size,0)
})
test('partial ready lines are buffered and a replaced worker identity fails closed',async()=>{
  const t=fixture(),connect=t.api.request('connect','合成会话')
  t.child.stdout.emit('data','{"ready":tr');assert.equal(t.writes.length,0)
  t.child.stdout.emit('data','ue,"protocol":2,"processId":77}\n');assert.equal(t.writes.length,1)
  t.reply({success:true,processId:88});assert.equal((await connect).success,false);assert.equal(t.stats().stops,1)
})

test('a matching draft stays pending until an explicit confirmation request',async()=>{
  const t=fixture();t.ready()
  const first=t.api.request('send','6767676767')
  assert.equal(t.writes[0].confirmDraft,undefined)
  t.reply({success:false,matchingDraft:true,mode:'direct'})
  assert.equal((await first).matchingDraft,true)
  assert.equal(t.writes.length,1)
  const next=t.api.request('send','6767676767',{confirmDraft:true})
  assert.equal(t.writes[1].confirmDraft,true)
  t.reply({success:true})
  assert.equal((await next).success,true)
  t.api.close()
})

test('a read-only canvas response cannot be mistaken for a native editor',async()=>{
  const t=fixture(), connect=t.api.request('connect','合成会话',{allowSelection:false})
  t.ready()
  assert.deepEqual(t.writes,[{id:1,method:'connect',chat:'合成会话',allowSelection:false}])
  t.reply({success:true,mode:'direct',canvas:true,processId:77})
  assert.equal((await connect).canvas,true)
  t.api.close()
})
