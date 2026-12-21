// Synthetic, offline. Run with node scripts/bench-refresh.cjs from the app root.
const {buildSync}=require('esbuild')
const assert=require('node:assert/strict')
const compiled=buildSync({stdin:{contents:`
 export {useChatStore} from './src/stores/chatStore'
 export {reconcileLiveMessages} from './src/utils/liveMessages'
 export {reconcileLiveSessions} from './src/utils/liveSessions'
`,resolveDir:process.cwd()},bundle:true,platform:'node',format:'cjs',write:false})
const api={}
new Function('module','require',compiled.outputFiles[0].text)(api,require)
const {useChatStore:store,reconcileLiveMessages:merge,reconcileLiveSessions:sync}=api.exports
const row=n=>({_db_path:'test.db',_table_name:'t',messageKey:'row'+n,localId:n,serverId:n,createTime:1710000000+n,sortSeq:n,rawContent:'测试'+n,localType:1})
function measure(name,run){
 const times=[]
 for(let i=0;i<44;i++){
  const start=performance.now()
  run(i)
  if(i>=4)times.push(performance.now()-start)
 }
 times.sort((a,b)=>a-b)
 console.log(name,{medianMs:+times[19].toFixed(3),p95Ms:+times[37].toFixed(3)})
}
let rows=Array.from({length:20000},(_,i)=>row(i+1))
store.getState().setMessages(rows)
measure('20000 history, 240 tail, one append',i=>{
 rows=merge(rows,[...rows.slice(-239).map(r=>({...r})),row(20001+i)])
 store.getState().setMessages(rows)
 assert.equal(rows.length,20001+i)
})
const peers=Array.from({length:5000},(_,i)=>({username:'contact'+i,summary:'demo',lastTimestamp:i,unreadCount:0,isMuted:false}))
const copy=peers.map(p=>({...p}))
measure('5000 sessions, no change',()=>assert.equal(sync(peers,copy),peers))
