const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path'),{transformSync}=require('esbuild')
const moduleUnderTest={exports:{}}
vm.runInNewContext(transformSync(fs.readFileSync(path.resolve(__dirname,'../src/utils/liveMessages.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:moduleUnderTest,exports:moduleUnderTest.exports})
const {reconcileLiveMessages:reconcile}=moduleUnderTest.exports
const row=(id,extra={})=>({localId:id,serverId:0,messageKey:'stable-'+id,_db_path:'synthetic/message_0.db',_table_name:'Msg_friend',createTime:100+id,sortSeq:id,rawContent:'text '+id,parsedContent:'text '+id,...extra})
test('unchanged full and partial IPC metadata preserves the array and local decoded fields',()=>{
 const original=row(1,{imageLocalPath:'synthetic/local.png',reactions:[{members:['a','b']}]}),current=[original]
 assert.equal(reconcile(current,[{...original,reactions:[{members:['a','b']}]}]),current)
 assert.equal(reconcile(current,[row(1)]),current)
 assert.equal(reconcile(current,[]),current)
})
test('raw content edits drop obsolete local media, quote and parse fields',()=>{
 const original=row(1,{imageLocalPath:'old',quotedContent:'old quote',nested:{old:true}}),current=[original]
 const result=reconcile(current,[row(1,{rawContent:'new raw',parsedContent:'new text',messageKey:'incoming-new-key'})])
 assert.notEqual(result,current);assert.equal(result[0].messageKey,'stable-1')
 for(const key of ['imageLocalPath','quotedContent','nested'])assert.equal(Object.hasOwn(result[0],key),false)
 assert.equal(original.imageLocalPath,'old');assert.equal(result[0].parsedContent,'new text')
})
test('an explicit undefined field clears old metadata while omitted fields remain intact',()=>{
 const original=row(1,{quotedContent:'quote',imageMd5:'old'}),result=reconcile([original],[row(1,{imageMd5:undefined})])
 assert.equal(result[0].quotedContent,'quote');assert.equal(result[0].imageMd5,undefined)
 assert.equal(Object.hasOwn(result[0],'imageMd5'),true)
})
test('duplicate incoming rows update the same addition and retain its original React key',()=>{
 const current=[row(1)],result=reconcile(current,[row(2),row(2,{messageKey:'new-key',parsedContent:'latest'})])
 assert.equal(result.length,2);assert.equal(result[0],current[0]);assert.equal(result[1].parsedContent,'latest');assert.equal(result[1].messageKey,'stable-2')
})
test('historical reading applies recalls in place and never appends a distant fresh page',()=>{
 const original=row(1),result=reconcile([original],[row(1,{recallText:'你撤回了一条消息'}),row(99)],false)
 assert.equal(result.length,1);assert.equal(result[0].recallText,'你撤回了一条消息');assert.equal(original.recallText,undefined)
})
test('immutable input arrays and rows are preserved when updates require reordering',()=>{
 const first=Object.freeze(row(1)),second=Object.freeze(row(2)),current=Object.freeze([first,second])
 const result=reconcile(current,[row(1,{createTime:999})])
 assert.equal(result[0],second);assert.equal(result[1].localId,1);assert.equal(current[0],first)
})
test('matching local IDs in different shards remain distinct',()=>{
 const current=[row(1)],result=reconcile(current,[row(1,{_db_path:'synthetic/message_1.db',messageKey:'other-shard'})])
 assert.equal(result.length,2);assert.equal(result[0],current[0]);assert.equal(result[1]._db_path,'synthetic/message_1.db')
})
test('nested reaction edits and compound metadata changes are not hidden by the fast comparison',()=>{
 const original=row(1,{reactions:[{members:['a','b']}],metadata:{voice:{duration:10}}})
 const result=reconcile([original],[row(1,{reactions:[{members:['a']}],metadata:{voice:{duration:11}}})])
 assert.equal(result[0].reactions[0].members.length,1);assert.equal(result[0].metadata.voice.duration,11)
})

const liveSessions = {exports:{}}
vm.runInNewContext(transformSync(fs.readFileSync(path.resolve(__dirname,'../src/utils/liveSessions.ts'),'utf8'),{loader:'ts',format:'cjs'}).code,{module:liveSessions,exports:liveSessions.exports})
const incoming = liveSessions.exports.hasIncomingSessionActivity

test('same-second messages and incoming reads with unchanged counters can notify', () => {
  const previous = {username:'friend',lastTimestamp:100,unreadCount:1,summary:'previous',lastMsgType:1,lastMsgSender:'friend',selfAccountId:'self'}
  assert.equal(incoming(previous, {...previous, unreadCount:2}), true)
  assert.equal(incoming(previous, {...previous, summary:'another same-second message'}), true)
  assert.equal(incoming(previous, {...previous, lastTimestamp:101}), true)
  assert.equal(incoming(previous, {...previous, lastTimestamp:101, unreadCount:0}), true)
  assert.equal(incoming(previous, {...previous, unreadCount:0}), false)
  assert.equal(incoming(previous, {...previous}), false)
  assert.equal(incoming(previous, {...previous, lastTimestamp:101, lastMsgSender:'accountId_self_abcd'}), false)
  assert.equal(incoming(previous, {...previous, unreadCount:2, isMuted:true}), false)
  assert.equal(incoming(previous, {...previous, unreadCount:2, isFolded:true}), false)
  assert.equal(incoming(previous, {...previous, summary:'recalled',lastMsgType:10002}), false)
})

const applyEdit = moduleUnderTest.exports.applySavedMessageEdit
test('saving text keeps the timeline, row key and unaffected rows across the next live refresh', () => {
  const before = Object.freeze([row(1), row(2, {quotedContent: 'old'}), row(3)])
  const edited = row(2, {rawContent: 'saved', parsedContent: 'saved', messageKey: 'reparsed'})
  const after = applyEdit(before, before[1], edited, 'saved', 102)
  assert.deepEqual(after.map(r => r.localId), [1, 2, 3])
  assert.equal(after[0], before[0]); assert.equal(after[2], before[2])
  assert.equal(after[1].messageKey, before[1].messageKey)
  assert.equal(after[1].quotedContent, undefined)
  assert.equal(after[1].parsedContent, 'saved')
  assert.equal(reconcile(after, [edited]), after)
  const latest = reconcile(after, [row(4)])
  assert.deepEqual(latest.map(r => r.localId), [1, 2, 3, 4])
  assert.equal(latest[1].parsedContent, 'saved')
})
test('changing time only moves the selected shard row, with stable ordering for same-second messages', () => {
  const sibling = row(1, {_db_path:'other.db', messageKey:'sibling'})
  const before = [row(1, {sortSeq:5}), sibling, row(2), row(3)]
  const after = applyEdit(before, before[0], undefined, 'new', 102)
  assert.deepEqual(after.map(r => r.messageKey), ['sibling','stable-2','stable-1','stable-3'])
  assert.equal(after[0], sibling); assert.equal(after[2].parsedContent, 'new')
  assert.equal(applyEdit(after, row(9), undefined, 'absent', 109), after)
})

test('a late IPC tail cannot roll back a saved edit and the next fresh read still appends new messages', async () => {
  let dispose, resolveTail, pending, state, reads = 0
  const original = row(1), saved = row(1, {parsedContent: 'edited', rawContent: 'edited'})
  const store = Object.assign(selector => selector(state), {
    getState: () => state, subscribe: () => () => {}
  })
  state = {currentSessionId:'friend', isConnected:true, messages:[original],
    setMessages(messages) { state = {...state, messages} }}
  const noOp = () => {}, events = {addEventListener:noOp, removeEventListener:noOp}
  const api = {config:{onChanged: () => noOp}, chat:{onWcdbChange: () => noOp,
    getSessions: async () => ({success:true,sessions:[]}),
    getLiveMessages: async () => ++reads === 1 ? new Promise(r => {resolveTail = r}) :
      {success:true, messages:[saved,row(2)],revision:'fresh'} }}
  const deps = {'react':{useEffect(fn) {dispose = fn()}, useRef:current => ({current})},
    '../stores/appStore':{useAppStore:store}, '../stores/chatStore':{useChatStore:store},
    '../utils/liveMessages':moduleUnderTest.exports, '../utils/liveSessions':liveSessions.exports}
  const mod = {exports:{}}
  vm.runInNewContext(transformSync(fs.readFileSync(path.resolve(__dirname,'../src/components/GlobalSessionMonitor.tsx'),'utf8'),
    {loader:'tsx',format:'cjs'}).code, {module:mod, exports:mod.exports, require:name=>deps[name] || {},
    window:{...events, electronAPI:api}, document:{...events, visibilityState:'visible',querySelector:()=>true},
    setTimeout:fn => {pending = fn; return 1}, clearTimeout:noOp, setInterval:noOp, clearInterval:noOp})
  mod.exports.GlobalSessionMonitor({enabled:true,viewingChat:true})
  pending(); pending = null
  state.setMessages(applyEdit(state.messages, original, saved, 'edited', saved.createTime))
  resolveTail({success:true,messages:[original],revision:'stale'})
  await new Promise(setImmediate)
  assert.equal(state.messages[0].parsedContent,'edited')
  assert.equal(typeof pending,'function')
  pending(); await new Promise(setImmediate)
  assert.equal(reads,2); assert.deepEqual(state.messages.map(m=>m.parsedContent),['edited','text 2'])
  dispose()
})
