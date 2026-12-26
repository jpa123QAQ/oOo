const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),Module=require('node:module'),{buildSync}=require('esbuild');
function load(file){const m=new Module(file,module);m.filename=file;m.paths=module.paths;m._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file);return m.exports}
const {WeChatSendCoordinator}=load(path.resolve(__dirname,'../electron/services/wechatSender.ts'));

function setup(options = {}) {
  let scope = 'account-a', closed = 0
  const calls = []
  const transport = {
    async request(method, value) {
      calls.push({method, value})
      return {success: true, message: 'submitted'}
    },
    close() { closed++ }
  }
  const coordinator = new WeChatSendCoordinator({
    scope: () => scope,
    sessions: async () => [{username: 'friend', displayName: '合成测试联系人'}],
    open: () => transport,
    ...options
  })
  return {coordinator, calls, setScope: value => { scope = value }, closed: () => closed}
}

test('overlapping heartbeat requests share one native check and one recovery result', async () => {
  let finish, checks = 0;
  const t = setup({open: () => ({async request(method) {
    if (method === 'connect') return {success: true};
    checks++;
    return new Promise(resolve => { finish = resolve });
  }, close() {} })});
  const connected = await t.coordinator.connect(1, 'friend');
  const input = {session: 'friend', token: connected.token};
  const pending = Array.from({length: 25}, () => t.coordinator.status(1, input));
  assert.equal(checks, 1);
  finish({success: false});
  assert.ok((await Promise.all(pending)).every(result => result.recovering));
  const next = t.coordinator.status(1, input);
  assert.equal(checks, 2);
  finish({success: true});
  assert.equal((await next).success, true);
});
test('a window with no verified editor returns a recoverable preflight without a handoff', async () => {
  const operations = []
  const t = setup({
    open: () => ({async request(method, value) {
      operations.push([method, value])
      if (method === 'connect') return {success: true, mode: 'window'}
      return {success: false, mode: 'window', reason: 'controls-unavailable', recovering: true}
    }, close() {}})
  })
  const connection = await t.coordinator.connect(1, 'friend', {allowSelection: true})
  const result = await t.coordinator.send(1, {
    session: 'friend', token: connection.token, requestId: 'window-001', text: '保留草稿'
  })
  assert.equal(result.success, false)
  assert.equal(result.mode, 'window')
  assert.equal(result.uncertain, undefined)
  assert.deepEqual(operations, [['connect', '合成测试联系人'], ['send', '保留草稿']])
})

test('ordinary background sending validates owner, token and duplicate request IDs', async () => {
  const t = setup()
  const connection = await t.coordinator.connect(1, 'friend', {allowSelection: true})
  const input = {session: 'friend', token: connection.token, requestId: 'background-001', text: '合成发送'}
  assert.equal((await t.coordinator.send(2, input)).success, false)
  assert.equal((await t.coordinator.send(1, input)).success, true)
  assert.equal((await t.coordinator.send(1, input)).success, false)
  assert.equal(t.calls.filter(item => item.method === 'send').length, 1)
})
test('soft native window failures retain their token and block sending until a healthy read',async()=>{let healthy=false,closed=0;const t=setup({open:()=>({async request(method){return method==='connect'||healthy?{success:true}:{success:false,error:'window temporarily unavailable'}},close(){closed++}})}),r=await t.coordinator.connect(1,'friend');for(let i=0;i<20;i++){assert.equal((await t.coordinator.status(1,{session:'friend',token:r.token})).recovering,true);assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'})).success,false)}assert.equal(closed,0);healthy=true;assert.equal((await t.coordinator.status(1,{session:'friend',token:r.token})).success,true);assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'})).success,true)});

test('a healthy heartbeat restores the same token after a temporary window failure', async () => {
  let healthy = false, closed = 0, sends = 0
  const t = setup({open: () => ({async request(method) { if (method === 'connect') return {success: true}; if (method === 'status') return {success: healthy}; sends++; return {success: true} }, close() { closed++ }})})
  const r = await t.coordinator.connect(1, 'friend'), input = {session: 'friend', token: r.token}
  assert.equal((await t.coordinator.status(1, input)).recovering, true)
  assert.equal((await t.coordinator.send(1, {...input, requestId: 'request-one', text: 'synthetic'})).success, false)
  healthy = true
  assert.equal((await t.coordinator.status(1, input)).success, true)
  assert.equal((await t.coordinator.send(1, {...input, requestId: 'request-one', text: 'synthetic'})).success, true)
  assert.equal(sends, 1); assert.equal(closed, 0)
})

test('a failed native preflight blocks subsequent sends until a fresh readiness check', async () => {
  let attempts = 0
  const t = setup({open: () => ({async request(method) {
    if (method !== 'send') return {success: true}
    attempts++
    return {success: false, reason: 'conversation-mismatch', recovering: true}
  }, close() {} })})
  const connected = await t.coordinator.connect(1, 'friend')
  const input = {session: 'friend', token: connected.token, text: '合成草稿'}
  const first = await t.coordinator.send(1, {...input, requestId: 'first-try'})
  assert.equal(first.reason, 'conversation-mismatch')
  assert.equal(await t.coordinator.send(1, {...input, requestId: 'second-try'}).then(result => result.recovering), true)
  assert.equal(attempts, 1)
  assert.equal((await t.coordinator.status(1, input)).success, true)
  await t.coordinator.send(1, {...input, requestId: 'last-try'})
  assert.equal(attempts, 2)
})
test('an unavailable sender disconnects its token instead of retaining a false connected status',async()=>{const t=setup({open:()=>({async request(method){return method==='connect'?{success:true}:{success:false,disconnected:true,error:'component stopped'}},close(){}})}),r=await t.coordinator.connect(1,'friend');assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'})).disconnected,true);assert.equal((await t.coordinator.status(1,{session:'friend',token:r.token})).success,false)});
test('sending binds the exact account, renderer, conversation and token',async()=>{const t=setup(),r=await t.coordinator.connect(7,'friend');assert.equal(r.success,true);assert.equal((await t.coordinator.send(8,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'})).success,false);assert.equal((await t.coordinator.send(7,{session:'friend',token:r.token,requestId:'request-002',text:'synthetic'})).success,true);assert.equal(t.calls.filter(c=>c.method==='send').length,1)});
test('account changes invalidate existing sender bindings before touching WeChat',async()=>{const t=setup(),r=await t.coordinator.connect(1,'friend');t.setScope('account-b');assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'})).success,false);assert.equal(t.calls.length,1);assert.equal(t.closed(),1)});
test('identical request IDs never invoke a send twice',async()=>{const t=setup(),r=await t.coordinator.connect(1,'friend'),request={session:'friend',token:r.token,requestId:'request-001',text:'synthetic'};await t.coordinator.send(1,request);assert.equal((await t.coordinator.send(1,request)).success,false);assert.equal(t.calls.length,2)});
test('invalid text, unknown recipients and duplicate names do not invoke sending',async()=>{const t=setup(),r=await t.coordinator.connect(1,'friend');for(const text of ['', ' ', '\0', '中文'.repeat(2000)])assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text})).success,false);assert.equal(t.calls.length,1);assert.equal((await t.coordinator.connect(1,'unknown')).success,false);const duplicate=setup({sessions:async()=>[{username:'a',displayName:'同名'},{username:'b',displayName:'同名'}]});assert.equal((await duplicate.coordinator.connect(1,'a')).success,false);assert.equal(duplicate.calls.length,0)});
test('parallel submissions are serialized by refusing a second in-flight request',async()=>{let finish;const t=setup({open:()=>({request:async(method)=>method==='connect'?{success:true}:new Promise(r=>finish=r),close(){}})}),r=await t.coordinator.connect(1,'friend');const first=t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'one'});assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-002',text:'two'})).success,false);finish({success:true});assert.equal((await first).success,true)});
test('unknown submission outcome disconnects without automatic retry',async()=>{let sends=0;const t=setup({open:()=>({async request(method){if(method==='connect')return{success:true};sends++;throw Error('transport closed')},close(){}})}),r=await t.coordinator.connect(1,'friend');const result=await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-001',text:'synthetic'});assert.equal(result.uncertain,true);assert.equal(sends,1);assert.equal((await t.coordinator.send(1,{session:'friend',token:r.token,requestId:'request-002',text:'synthetic'})).success,false)});
test('a stale connect completion cannot reconnect a window after disconnect',async()=>{let finish,closed=0;const t=setup({open:()=>({request:()=>new Promise(r=>finish=r),close(){closed++}})});const connecting=t.coordinator.connect(1,'friend');await new Promise(r=>setImmediate(r));t.coordinator.disconnect(1);finish({success:true});assert.equal((await connecting).success,false);assert.equal(closed,1)});
test('switching conversations reuses only the same owner and account helper, with a fresh token', async () => {
  let opens = 0, closes = 0
  const chats = []
  const t = setup({
    sessions: async () => [{username: 'friend', displayName: '合成好友'}, {username: 'other', displayName: '另一位合成好友'}],
    open() {
      opens++
      return {async request(method, chat) { assert.equal(method, 'connect'); chats.push(chat); return {success: true} }, close() { closes++ }}
    }
  })
  const first = await t.coordinator.connect(1, 'friend')
  t.coordinator.disconnect(1, true)
  const second = await t.coordinator.connect(1, 'other')
  assert.equal(opens, 1)
  assert.notEqual(first.token, second.token)
  assert.deepEqual(chats, ['合成好友', '另一位合成好友'])
  assert.equal((await t.coordinator.status(1, {session: 'friend', token: first.token})).disconnected, true)
  t.coordinator.disconnect(1, true)
  t.setScope('account-b')
  await t.coordinator.connect(1, 'friend')
  assert.equal(opens, 2)
  assert.equal(closes, 1)
  t.coordinator.close()
  assert.equal(closes, 2)
})
test('a cancelled connection does not delay a new chat or overwrite its token', async () => {
  let release, opens = 0, closes = 0
  const t = setup({
    sessions: async () => [{username: 'friend'}, {username: 'other'}],
    open() {
      const id = ++opens
      return {request: async method => id === 1 ? new Promise(resolve => { release = resolve }) : {success: true}, close() { closes++ }}
    }
  })
  const old = t.coordinator.connect(1, 'friend')
  await new Promise(resolve => setImmediate(resolve))
  t.coordinator.disconnect(1, true)
  const current = await t.coordinator.connect(1, 'other')
  release({success: true})
  assert.equal((await old).success, false)
  assert.ok(current.token)
  assert.equal((await t.coordinator.status(1, {session: 'other', token: current.token})).success, true)
  assert.equal(closes, 1)
  t.coordinator.close()
})
test('two chat windows cannot submit into the single WeChat input box concurrently',async()=>{let finish,sends=0;const t=setup({open:()=>({request:async(method)=>{if(method==='connect')return{success:true};sends++;return new Promise(r=>finish=r)},close(){}})}),a=await t.coordinator.connect(1,'friend'),b=await t.coordinator.connect(2,'friend');const sending=t.coordinator.send(1,{session:'friend',token:a.token,requestId:'request-001',text:'one'});assert.equal((await t.coordinator.send(2,{session:'friend',token:b.token,requestId:'request-002',text:'two'})).success,false);assert.equal(sends,1);finish({success:true});await sending});
const {reconcileLiveMessages}=load(path.resolve(__dirname,'../src/utils/liveMessages.ts'));
test('an obsolete token reports disconnection without closing a replacement connection', async () => {
  const t = setup(), old = await t.coordinator.connect(1, 'friend'), replacement = await t.coordinator.connect(1, 'friend');
  const closed = t.closed();
  const stale = await t.coordinator.send(1, {session: 'friend', token: old.token, requestId: 'request-old', text: 'synthetic'});
  assert.equal(stale.disconnected, true);
  assert.equal(t.closed(), closed);
  assert.equal((await t.coordinator.send(1, {session: 'friend', token: replacement.token, requestId: 'request-new', text: 'synthetic'})).success, true);
});
test('connecting cannot switch conversations or close a helper during a submission', async () => {
  let finish, opened = 0, closed = 0;
  const t = setup({open: () => { opened++; return {request: async method => method === 'connect' ? {success: true} : new Promise(resolve => { finish = resolve }), close() { closed++ }} }});
  const connection = await t.coordinator.connect(1, 'friend');
  const sending = t.coordinator.send(1, {session: 'friend', token: connection.token, requestId: 'request-one', text: 'synthetic'});
  assert.equal((await t.coordinator.connect(1, 'friend')).success, false);
  assert.equal((await t.coordinator.connect(2, 'friend')).success, false);
  assert.equal(opened, 1);
  assert.equal(closed, 0);
  finish({success: true});
  assert.equal((await sending).success, true);
});
test('a pending conversation connection blocks both other connections and sends', async () => {
  let finish, opened = 0, sends = 0;
  const t = setup({open: () => { const number = ++opened; return {async request(method) { if (method === 'connect') return number === 1 ? {success: true} : new Promise(resolve => { finish = resolve }); sends++; return {success: true} }, close() {} } }});
  const first = await t.coordinator.connect(1, 'friend');
  const connecting = t.coordinator.connect(2, 'friend');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await t.coordinator.connect(3, 'friend')).success, false);
  assert.equal((await t.coordinator.send(1, {session: 'friend', token: first.token, requestId: 'request-one', text: 'synthetic'})).success, false);
  assert.equal(opened, 2);
  assert.equal(sends, 0);
  finish({success: true});
  assert.equal((await connecting).success, true);
  assert.equal((await t.coordinator.send(1, {session: 'friend', token: first.token, requestId: 'request-two', text: 'synthetic'})).success, true);
});
test('cancelled session lookups never start a native connection after account or conversation changes', async () => {
  for (const change of ['account', 'conversation']) {
    let finish, opened = 0;
    const t = setup({sessions: () => new Promise(resolve => { finish = resolve }), open() { opened++; throw Error('must not open') }});
    const connecting = t.coordinator.connect(1, 'friend');
    if (change === 'account') t.setScope('account-b'); else t.coordinator.disconnect(1);
    finish([{username: 'friend', displayName: '合成测试联系人'}]);
    assert.equal((await connecting).success, false);
    assert.equal(opened, 0);
  }
});
test('a completed heartbeat cannot confirm a connection for a replaced account', async () => {
  let finish;
  const t = setup({open: () => ({request: async method => method === 'connect' ? {success: true} : new Promise(resolve => { finish = resolve }), close() {} })});
  const connection = await t.coordinator.connect(1, 'friend');
  const checking = t.coordinator.status(1, {session: 'friend', token: connection.token});
  t.setScope('account-b');
  finish({success: true});
  assert.equal((await checking).disconnected, true);
});
test('a late heartbeat error cannot interrupt an active send or cause a retry', async () => {
  let rejectStatus, finishSend, closed = 0, sends = 0;
  const t = setup({open: () => ({request: async method => {
    if (method === 'connect') return {success: true};
    if (method === 'status') return new Promise((_, reject) => { rejectStatus = reject });
    sends++;
    return new Promise(resolve => { finishSend = resolve });
  }, close() { closed++ }})});
  const connection = await t.coordinator.connect(1, 'friend');
  const checking = t.coordinator.status(1, {session: 'friend', token: connection.token});
  const sending = t.coordinator.send(1, {session: 'friend', token: connection.token, requestId: 'request-one', text: 'synthetic'});
  rejectStatus(Error('stale heartbeat'));
  assert.equal((await checking).success, true);
  assert.equal(closed, 0);
  finishSend({success: true});
  assert.equal((await sending).success, true);
  assert.equal(sends, 1);
});
const message=(id,extra={})=>({messageKey:'message-'+id,localId:id,serverId:0,localType:1,createTime:100,sortSeq:100,isSend:1,senderUsername:'self',parsedContent:'合成'+id,_db_path:'message_1.db',_table_name:'Msg_friend',...extra});
test('live reconciliation updates recalls in place, adds same-second messages and deduplicates',()=>{const original=message(2),current=[original],result=reconcileLiveMessages(current,[message(2,{recallText:'你撤回了一条消息'}),message(3),message(3)]);assert.equal(result.length,2);assert.equal(result[0].recallText,'你撤回了一条消息');assert.equal(result[0].isSend,1);assert.equal(reconcileLiveMessages(result,[message(2,{recallText:'你撤回了一条消息'}),message(3)]),result)});
test('live reconciliation keeps older reading position and separate shard identities',()=>{const current=[message(2)];const result=reconcileLiveMessages(current,[message(3),message(2,{recallText:'已撤回'})],false);assert.equal(result.length,1);assert.equal(result[0].recallText,'已撤回');assert.equal(reconcileLiveMessages(current,[message(2,{_db_path:'message_0.db'})]).length,2)});
test('editing raw content clears obsolete media/quote fields during live refresh without duplicating rows',()=>{const before=message(2,{rawContent:'old xml',imageMd5:'old',quotedContent:'old quote',messageKey:'stable'}),after=message(2,{rawContent:'new xml',parsedContent:'new title',imageMd5:undefined});const result=reconcileLiveMessages([before],[after]);assert.equal(result.length,1);assert.equal(result[0].imageMd5,undefined);assert.equal(result[0].quotedContent,undefined);assert.equal(result[0].messageKey,'stable');assert.equal(result[0].parsedContent,'new title');assert.equal(reconcileLiveMessages(result,[after]),result)});
test('a recent tail bypasses expensive history cursors while a large backlog still requests catch-up',()=>{const {liveTailContainsAnchor}=load(path.resolve(__dirname,'../src/utils/liveMessages.ts'));assert.equal(liveTailContainsAnchor([message(2,{recallText:'已撤回'}),message(3)],message(2)),true);assert.equal(liveTailContainsAnchor([message(2,{_db_path:'message_0.db'})],message(2)),false);assert.equal(liveTailContainsAnchor(Array.from({length:240},(_,i)=>message(i+1000)),message(2)),false)});

test('a disconnected idle worker is replaced before submission and receives no draft', async () => {
  let instances = 0
  const ops = []
  const t = setup({open() {
    const id = ++instances
    let dead = false
    return {async request(method) {
      ops.push([id, method])
      if (dead) return {success:false,disconnected:true}
      dead = id === 1
      return {success:true,mode:'direct'}
    }, close(){}}
  }})
  await t.coordinator.connect(1,'friend')
  const fresh = await t.coordinator.connect(1,'friend')
  const result = await t.coordinator.send(1,{session:'friend',token:fresh.token,requestId:'fixture-26',text:'test'})
  assert.equal(result.success,true)
  assert.deepEqual(ops,[[1,'connect'],[1,'connect'],[2,'connect'],[2,'send']])
})

test('native file grants cannot cross chat or owner, inject a path, mix text, or replay', async () => {
  const seen = []
  const t = setup({sessions:async()=>[{username:'friend'},{username:'another'}],
    open:()=>({async request(method, value, opts){if(method==='send')seen.push([value,opts.attachment.path]);return {success:true,mode:'direct'}}, close(){}})})
  const grant = await t.coordinator.pick(1,'friend','file',async()=>__filename)
  assert.ok(grant.id)
  assert.equal(grant.path,undefined)
  const send = async (owner,session,extra={}) => {
    const r=await t.coordinator.connect(owner,session)
    return t.coordinator.send(owner,{session,token:r.token,requestId:'attachment-fixture',attachmentId:grant.id,...extra})
  }
  assert.equal((await send(1,'another')).success,false)
  assert.equal((await send(2,'friend')).success,false)
  assert.equal((await send(1,'friend',{attachmentId:__filename})).success,false)
  assert.equal((await send(1,'friend',{text:'conflict'})).success,false)
  assert.equal((await send(1,'friend')).success,true)
  assert.equal((await send(1,'friend')).success,false)
  assert.deepEqual(seen,[['',__filename]])
  t.coordinator.close()
})


test('rapid messages share one discovery but validate names and reject duplicate requests',async()=>{
  let count=0,duplicate=false
  const t=setup({sessions:async()=>{count++;return [{username:'friend',displayName:'演示'},...(duplicate?[{username:'other',displayName:'演示'}]:[])]}})
  let binding=await t.coordinator.connect(1,'friend',{allowSelection:true})
  for(let i=0;i<20;i++){
    const result=await t.coordinator.send(1,{session:'friend',token:binding.token,text:'test',requestId:'request-'+i})
    assert.equal(result.success,true)
    binding=await t.coordinator.connect(1,'friend',{allowSelection:true,warmToken:binding.token})
  }
  assert.equal(t.calls.filter(c=>c.method==='connect').length,1)
  assert.equal(t.calls.filter(c=>c.method==='send').length,20)
  assert.equal(count,21)
  assert.equal((await t.coordinator.send(1,{session:'friend',token:binding.token,text:'test',requestId:'request-0'})).success,false)
  duplicate=true
  assert.equal((await t.coordinator.connect(1,'friend',{allowSelection:true,warmToken:binding.token})).success,false)
  t.coordinator.close()
})
test('warm path requires a live transport, stable identity and a fresh proof',async()=>{
  let opens=0, searches=0, alive=true, name='A'
  const t=setup({sessions:async()=>[{username:'friend',displayName:name}],open(){opens++;return {
    alive:()=>alive,close(){},async request(method){if(method==='connect')searches++;return {success:true}}
  }}})
  let r=await t.coordinator.connect(1,'friend')
  const next=()=>t.coordinator.connect(1,'friend',{allowSelection:true,warmToken:r.token})
  name='B';r=await next()
  assert.equal(searches,2)
  t.coordinator.connections.get(1).verifiedAt-=13000
  r=await next()
  assert.equal(searches,3)
  alive=false;r=await next()
  assert.equal(opens,2);assert.equal(searches,4)
  t.coordinator.close()
})
test('sending during focus check retains the helper and revalidates before send',async()=>{
  let finish,opens=0,closed=0
  const t=setup({open(){opens++;return {close(){closed++},async request(method){
    if(method==='status')return new Promise(resolve=>{finish=resolve})
    return {success:true}
  }}}})
  const r=await t.coordinator.connect(1,'friend')
  const pending=t.coordinator.status(1,{session:'friend',token:r.token})
  const connect=t.coordinator.connect(1,'friend',{allowSelection:true,warmToken:r.token})
  finish({success:true})
  await pending
  assert.equal((await connect).success,true)
  assert.equal(opens,1);assert.equal(closed,0)
  t.coordinator.close()
})

test('a same-name contact outside the session list stops selection before opening a helper',async()=>{
  const t=setup({sessions:async()=>[{username:'friend',displayName:'模拟',ambiguous:true}]})
  const result=await t.coordinator.connect(1,'friend',{allowSelection:true})
  assert.match(result.error,/同名/)
  assert.equal(t.calls.length,0)
  t.coordinator.close()
})
test('a canvas warm token still verifies the current target before a draft can be handed over',async()=>{
  const log=[]
  const t=setup({open:()=>({close(){},async request(method,chat,options){
    log.push([method,chat,options?.allowSelection])
    return method==='status'||options?.allowSelection?{success:false,reason:'conversation-mismatch'}:{success:true,canvas:true,mode:'direct'}
  }})})
  const c=t.coordinator
  const cold=await c.connect(1,'friend',{allowSelection:false})
  const active=await c.connect(1,'friend',{allowSelection:true,warmToken:cold.token})
  assert.equal(active.reason,'conversation-mismatch')
  assert.equal((await c.send(1,{session:'friend',token:cold.token,text:'synthetic',requestId:'one-only'})).success,false)
  assert.deepEqual(log,[['connect','合成测试联系人',false],['status','',undefined],['connect','合成测试联系人',true]])
  c.close()
})

test('warm verified canvas uses the original window with no selection or second submission',async()=>{
  const methods=[]
  const t=setup({open:()=>({close(){},async request(method){
    methods.push(method)
    return {success:true,mode:'direct',canvas:method==='connect'}
  }})})
  const c=t.coordinator
  const initial=await c.connect(1,'friend',{allowSelection:false})
  const next=await c.connect(1,'friend',{allowSelection:true,warmToken:initial.token})
  assert.equal(next.canvas,true)
  const req={session:'friend',token:next.token,text:'short',requestId:'test-000123'}
  assert.equal((await c.send(1,req)).success,true)
  assert.equal((await c.send(1,req)).success,false)
  assert.deepEqual(methods,['connect','status','send'])
  c.close()
})
