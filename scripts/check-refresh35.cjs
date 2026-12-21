const {test}=require('node:test')
const assert=require('node:assert/strict')
const {buildSync}=require('esbuild')
const text=buildSync({stdin:{contents:`
 export {useChatStore} from './src/stores/chatStore'
 export {reconcileLiveMessages} from './src/utils/liveMessages'
 export {reconcileLiveSessions} from './src/utils/liveSessions'
`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text
const api={}
new Function('module','require',text)(api,require)
const {useChatStore:store,reconcileLiveMessages:merge,reconcileLiveSessions:sync}=api.exports
const row=(n,extra={})=>({_db_path:'test.db',_table_name:'t',messageKey:'row'+n,localId:n,serverId:n,createTime:100+n,sortSeq:n,rawContent:'测试'+n,localType:1,...extra})
test('reuse across pure appends cannot corrupt an older snapshot, even on repeated branches',()=>{
 const start=Object.freeze([row(1)])
 const a=merge(start,[row(2)])
 const b=merge(start,[row(2,{rawContent:'b'})])
 assert.equal(b[1].rawContent,'b')
 assert.equal(a[1].rawContent,'测试2')
 assert.equal(merge(a,[row(2)]),a)
 assert.equal(merge(b,[row(3)],false),b)
 assert.deepEqual(merge(a,[row(4),row(3),row(4)]).map(r=>r.localId),[1,2,3,4])
})
test('time edits, unsorted history, recall and same ids on independent shards',()=>{
 const v=merge([row(3),row(1)],[row(4)])
 assert.deepEqual(v.map(r=>r.localId),[1,3,4])
 const w=merge(v,[row(3,{createTime:99,rawContent:'recall'}),row(1,{_db_path:'other.db'})])
 assert.deepEqual(w.map(r=>r.localId),[3,1,1,4])
 assert.equal(w[0].rawContent,'recall')
 assert.equal(merge(w,[row(4)]),w)
})
test('append updates aliases, replacements remove old aliases',()=>{
 const state=store.getState()
 state.reset()
 const a=[row(1)]
 state.setMessages(a)
 state.setMessages(merge(a,[row(2)]))
 state.appendMessages([row(2,{messageKey:'different'})])
 assert.equal(store.getState().messages.length,2)
 state.setMessages([row(1),row(3),row(4)])
 state.appendMessages([row(2)])
 assert.equal(store.getState().messages.length,4)
})
test('sessions handle truncations, moves and same position changes',()=>{
 const a=[1,2,3].map(username=>({username:String(username),unreadCount:0}))
 assert.deepEqual(sync(a,a.slice(0,2)),a.slice(0,2))
 assert.deepEqual(sync(a,[]),[])
 const moved=sync(a,[{...a[2]},a[0],{...a[1],unreadCount:1}])
 assert.equal(moved[0],a[2])
 assert.equal(moved[1],a[0])
 assert.equal(moved[2].unreadCount,1)
})
