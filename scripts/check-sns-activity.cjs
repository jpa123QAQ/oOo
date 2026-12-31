const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const Module=require('node:module')
const {buildSync}=require('esbuild')
function load(name) {
  const file=path.join(__dirname,'../electron/services',name+'.ts'), m=new Module(file,module)
  m.filename=file
  m.paths=module.paths
  m._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file)
  return m.exports
}
const {parseSnapshotRecord,parseSnapshotSns}=load('snapshotSns')
const {collectActivity,readNativeActivity}=load('snsActivity')
const {OpenWcdbCore}=load('openWcdbCore')
const xml=(id,author,content,activity='')=>'<root><TimelineObject><id>'+id+'</id><username>'+author+'</username><nickname>'+author+'</nickname><createTime>1700010000</createTime><contentDesc>'+content+'</contentDesc></TimelineObject>'+activity+'</root>'
const actions='<LikeUserList><LikeUser><userName>friend</userName><nickName>同名</nickName><createTime>1700080000000</createTime></LikeUser><LikeUser><username>other</username><nickname>同名</nickname></LikeUser><LikeUser><nickname>friend</nickname></LikeUser><LikeUser><username>friend</username></LikeUser></LikeUserList>'+
  '<comment_user_list><user_comment><username>other</username><cmtid>991</cmtid><nickname>同名</nickname><content>先发的</content></user_comment>'+
  '<user_comment><username>friend</username><cmtid>992</cmtid><nickname>小鹿</nickname><create_time>1700090000</create_time><ref_comment_id>991</ref_comment_id><content><![CDATA[天边的云 & 风]]></content></user_comment>'+
  '<user_comment><content>身份不明</content><nickname>小鹿</nickname><reply><username>friend</username></reply></user_comment></comment_user_list>'
const source=[
  xml('18446744073709551610','owner','海边',actions),
  xml('2','friend','日记','<likeList><like><username>owner</username><nickname>青柠</nickname></like></likeList><commentList><comment><username>owner</username><content>下次一起看</content></comment><comment><username>friend</username><content>好</content></comment></commentList>')]
const records=source.map((content,i)=>parseSnapshotRecord({content,tid:i}))
const request={watched:['friend','owner'],selected:'friend'}
test('exact author and actor identity, not display name, including duplicate names and replies',()=>{
  const r=collectActivity(records,request)
  assert.deepEqual(r.counts,{all:6,post:1,like:1,comment:2,liked:1,commented:1})
  assert.equal(r.unidentified,2)
  const [reply,like]=r.items
  assert.equal(reply.comment,'天边的云 & 风')
  assert.equal(reply.replyTo,'同名')
  assert.equal(reply.postId,'18446744073709551610')
  assert.equal(like.time,1700080000)
  assert.equal(r.items.find(a=>a.kind==='liked').time,0)
  assert.equal(r.items.find(a=>a.kind==='post').commentCount,2)
  assert.equal(r.items.some(i=>i.comment==='身份不明'),false)
  assert.equal(collectActivity(records,{selected:'同名',watched:[]}).counts.all,0)
  assert.equal(collectActivity(records,{selected:'小鹿',watched:[]}).counts.all,0)
})
test('regular timeline stays compatible and does not expose new structured identifiers',()=>{
  const p=parseSnapshotSns({content:source[0]})
  assert.deepEqual(p.likes,['同名','同名','friend'])
  assert.equal(p.comments[1].refNickname,'同名')
  assert.equal(p.comments[1].username,undefined)
  assert.equal(p.reactions,undefined)
  const item=collectActivity(records,request).items[0]
  for (const k of ['rawXml','media','location','comments','likes']) assert.ok(!(k in item))
})
test('changes to old posts, unlike, comment removal, and edits update the right local markers',()=>{
  const marker=records=>collectActivity(records,{watched:['friend','missing']}).stamps
  const a=marker(records)
  assert.deepEqual(marker([...records,records[0]]),a)
  for(const change of [actions.replaceAll('>friend<','>new<'),actions.replace('云','月'),'',actions.replace('小鹿','山泉').replace('1700090000','1700090001')]){
    const b=marker([parseSnapshotRecord({content:xml('18446744073709551610','owner','海边',change)}),records[1]])
    assert.notEqual(a[0].stamp,b[0].stamp)
    assert.equal(a[1].stamp,b[1].stamp)
  }
  const summary=collectActivity(records,{watched:['friend']})
  assert.equal(summary.items.length,0)
  assert.ok(!JSON.stringify(summary).includes('日记'))
})
test('search, filtering, per-page limits and no page boundary duplicates',()=>{
  const rows=Array.from({length:103},(_,i)=>parseSnapshotRecord({content:xml(i+1,'owner','海边',actions)}))
  const filtered={...request,kind:'comment',keyword:'天边'}
  const a=collectActivity(rows,filtered),b=collectActivity(rows,{...filtered,offset:40}),c=collectActivity(rows,{...filtered,offset:80})
  assert.equal(a.counts.comment,103)
  assert.equal(a.counts.like,0)
  assert.equal(a.items.length,40)
  assert.equal(new Set([...a.items,...b.items,...c.items].map(r=>r.postId)).size,103)
  assert.equal(collectActivity(rows,{...request,keyword:'海边'}).counts.all,206)
})
test('rejects malformed IPC input and nonsensical time values',()=>{
  for (const bad of [{watched:['']},{selected:'a@chatroom'},{watched:Array(201).fill('a')},{watched:'friend'},{kind:'__proto__'},{offset:-1},{offset:0.1},{keyword:'x'.repeat(129)}])
    assert.throws(()=>collectActivity(records,{...request,...bad}),/无效/)
  const row=parseSnapshotRecord({content:xml('42','owner','test',actions.replace('1700090000','-1'))})
  assert.equal(collectActivity([row],request).items.find(i=>i.kind==='comment').time,0)
})
test('snapshot path sees offscreen interactions, skips malformed records, and invalidates the cached summary',async()=>{
  const core=new OpenWcdbCore()
  let rev='one', rows=[...source.map((content,i)=>({tid:i,content})),{content:'<not-a-post/>'}]
  core.pick=()=>({})
  core.tableFor=()=>'SnsTimeLine'
  core.query=(_,q)=>q.startsWith('PRAGMA')?[]:rows
  core.fingerprint=()=>rev
  const first=await core.getFriendActivity(request)
  assert.equal(first.counts.all,6)
  assert.equal(first.skipped,1)
  assert.equal((await core.getSnsTimeline(1,0,['friend'])).timeline.length,1)
  rev='two';rows=rows.slice(1)
  const next=await core.getFriendActivity(request)
  assert.equal(next.counts.like,0)
  assert.notDeepEqual(first.stamps,next.stamps)
})
test('older provider with structured actors, XML and nickname-only strings',async()=>{
  const posts=[{id:'a',username:'owner',rawXml:source[0]},{id:'b',username:'owner',likes:['friend'],comments:[{userName:'friend',content:'晚安'}]}]
  const result=await readNativeActivity(request,async()=>({success:true,timeline:posts}))
  assert.equal(result.counts.like,1)
  assert.equal(result.counts.comment,2)
  assert.equal((await readNativeActivity(request,async()=>({success:false}))).success,false)
  assert.equal((await readNativeActivity(request,async()=>({success:true,timeline:Array(250).fill(posts[0])}))).success,false)
})

test('snapshot index reuses input, pages and counts without retaining stale revisions',()=>{
  const {createActivityIndex}=load('snsActivity')
  let scans=0
  const read=createActivityIndex({*[Symbol.iterator](){scans++;yield* records}})
  const initial=read(request)
  assert.deepEqual(read({...request,kind:'comment'}).stamps,initial.stamps)
  assert.deepEqual(read({...request,selected:'owner'}).counts,{all:9,post:1,like:1,comment:1,liked:3,commented:3})
  assert.deepEqual(read({...request,keyword:'海边'}).baseline,initial.baseline)
  assert.equal(scans,1)
  assert.equal(read({...request,baseline:initial.baseline,changesOnly:true}).counts.all,0)
  const next=createActivityIndex(records.slice(1))(request)
  assert.notEqual(initial.baseline.stamp,next.baseline.stamp)
})
test('show changed rows across old posts, edits and identical names, never display removed activity',()=>{
  const base=collectActivity(records,request).baseline
  const edited=parseSnapshotRecord({content:source[0].replace('天边','山边')})
  const late=parseSnapshotRecord({content:xml('99','owner','很久以前',actions).replace('1700010000','100')})
  const q={...request,baseline:base,changesOnly:true}
  const mixed=collectActivity([edited,records[1],late],q)
  assert.equal(mixed.changedCount,3)
  assert.equal(mixed.items.filter(i=>i.postId==='99').length,2)
  assert.equal(mixed.items.every(i=>i.changed),true)
  assert.equal(collectActivity([edited,records[1],late],{...q,keyword:'山边'}).counts.all,1)
  assert.equal(collectActivity(records.slice(1),q).changedCount,0)
  assert.equal(collectActivity(records.slice(1),q).items.length,0)
  assert.ok(!JSON.stringify(base).includes('天边'))
  assert.throws(()=>collectActivity(records,{...q,baseline:{...base,tokens:['fake']}}))
  assert.throws(()=>collectActivity(records,{...q,changesOnly:'yes'}))
})
test('large histories keep full totals but never flag unknown older rows after removal or timestamp ties',()=>{
  const long=Array.from({length:550},(_,i)=>parseSnapshotRecord({content:xml(i+1,'friend','日记').replace('1700010000',String(1000+i))}))
  const a=collectActivity(long,request).baseline
  assert.equal(a.total,550)
  assert.equal(a.tokens.length,512)
  assert.equal(collectActivity(long.slice(0,-2),{...request,baseline:a}).changedCount,0)
  const extra=parseSnapshotRecord({content:xml('9000','friend','新记录')})
  const b=collectActivity([...long,extra],{...request,baseline:a,changesOnly:true})
  assert.equal(b.changedCount,1)
  assert.equal(b.items[0].postId,'9000')
  const tied=long.map(r=>({...r,post:{...r.post,createTime:1000}}))
  const c=collectActivity(tied,request).baseline
  assert.equal(collectActivity(tied.slice(5),{...request,baseline:c}).changedCount,0)
})


test('timeline range and pagination match a full scan across tied times and sparse filters',async()=>{
  const core=new OpenWcdbCore()
  const posts=Array.from({length:275},(_,i)=>({id:String(i),username:'p'+(i%7),contentDesc:i%4?'晚霞':'云',createTime:300-Math.floor(i/3)}))
  core.snsPosts=()=>({posts,fingerprint:'mock',skipped:2})
  for(const [a,b] of [[0,0],[0,211],[300,0],[220,288],[273,273],[300,250],[1,2],[500,0],[0,600]]) {
    for(const ids of [undefined,[],['p2'],['p1','p4','p2'],['missing']]) {
      for(const text of ['', '晚霞']) {
        const expected=posts.filter(p=>(!a||p.createTime>=a)&&(!b||p.createTime<=b)&&
          (!ids?.length||ids.includes(p.username))&&(!text||p.contentDesc.includes(text)))
        for(const offset of [0,1,17,40,expected.length,expected.length+8]) {
          const response=await core.getSnsTimeline(17,offset,ids,text,a,b)
          assert.deepEqual(response.timeline,expected.slice(offset,offset+17))
          assert.equal(response.hasMore,expected.length>offset+17)
          assert.equal(response.skippedInvalid,2)
        }
      }
    }
  }
})
test('one-row revision probes stop after finding the next match',async()=>{
  let scanned=0
  const core=new OpenWcdbCore()
  const posts=Array.from({length:10000},(_,i)=>({id:String(i),get username(){scanned++;return i%2?'a':'b'},createTime:20000-i}))
  core.snsPosts=()=>({posts,fingerprint:'mock',skipped:0})
  const result=await core.getSnsTimeline(1,0,['a'])
  assert.equal(result.timeline[0].id,'1')
  assert.equal(result.hasMore,true)
  assert.equal(scanned,4)
})
test('local date ranges include the first midnight and use interaction time on older posts',()=>{
  const {activitySince}=load('../../shared/snsActivity')
  const now=new Date(2027,0,4,23,59,59,999)
  assert.equal(activitySince(0,now.getTime()),0)
  assert.equal(activitySince(7,now.getTime()),new Date(2026,11,29).getTime()/1000)
  assert.equal(activitySince(30,now.getTime()),new Date(2026,11,6).getTime()/1000)
  const all=collectActivity(records,request)
  const recent=collectActivity(records,{...request,since:1700080000})
  assert.deepEqual(recent.items.map(item=>item.kind),['comment','like'])
  assert.deepEqual(recent.baseline,all.baseline)
  assert.equal(collectActivity(records,{...request,since:1700080001}).counts.all,1)
  assert.equal(collectActivity(records,{...request,since:1700010000}).counts.all,6)
  assert.equal(collectActivity(records,{...request,since:1700090001}).counts.all,0)
  const windowed=collectActivity(records,{...request,baseline:collectActivity([],request).baseline,changesOnly:true,since:1700090001})
  assert.equal(windowed.changedCount,6)
  assert.equal(windowed.items.length,0)
  for (const since of [NaN,Infinity,-1,'100',1.5]) assert.throws(()=>collectActivity(records,{...request,since}),/无效/)
})
