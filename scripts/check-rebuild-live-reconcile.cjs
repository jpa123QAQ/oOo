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
