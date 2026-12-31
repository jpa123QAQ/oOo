const { test } = require('node:test')
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const path = require('node:path')

function load(name, document) {
  const code = buildSync({entryPoints:[path.resolve(__dirname,'../src/'+name+'.ts')], platform:'node',
    bundle:true, format:'cjs', write:false, external:['react']}).outputFiles[0].text
  const mod = {exports:{}}
  new Function('module','exports','document','require',code)(mod,mod.exports,document,require)
  return mod.exports
}
const { buildSessionIndex, filterSessionRows, sessionExcerpt } = load('utils/sessionSearch')
const { mergeSessionStatus } = load('utils/liveSessions')
const { summarizeBand } = load('utils/notificationSampling')
const row = (username,t,extra={}) => Object.freeze({username,lastTimestamp:t,summary:'写给未来',unreadCount:1,...extra})

test('search keeps pinned order, virtual counts and IDs separate, does not mutate rows', () => {
  const sessions=Object.freeze([row('main',80),row('pinned',1,{isPinned:true}),row('gh_new',24),
    row('old',11,{isFolded:true}),row('gh_old',5),row('new',51,{isFolded:true,unreadCount:3})])
  const {visible, folded, sessionLookupMap}=buildSessionIndex(sessions)
  assert.deepEqual(visible.map(x=>x.username),['pinned','main','placeholder_foldgroup','official_accounts_virtual'])
  assert.equal(visible[2].unreadCount,4)
  assert.equal(visible[3].unreadCount,2)
  assert.equal(visible[3].lastTimestamp,24)
  assert.equal(sessionLookupMap.size,6)
  assert.equal(sessionLookupMap.get('main'),sessions[0])
  assert.deepEqual(folded.map(x=>x.username),['old','new'])
  assert.equal(filterSessionRows(visible,'  '),visible)
  assert.equal(filterSessionRows(visible,'未来').length,0)
  assert.equal(filterSessionRows(folded,'未来',true).length,2)
  const supplied=buildSessionIndex([...sessions,row('placeholder_foldgroup',10),row('official_accounts_virtual',21)])
  assert.equal(supplied.visible.length,4)
})
test('mixed-case aliases, names, trimmed pasted IDs, and ambiguous fields',()=>{
  const rows=[row('Account',11,{displayName:'阿月🌙',alias:'FancyMoon'}),row('other',13,{alias:'other'})]
  for(const [text,field] of [['  aCCouNt  ','accountId'],['mOOn','alias'],['🌙','name'],['other',undefined]]) {
    const filtered = filterSessionRows(rows,text)
    assert.equal(filtered.length,1)
    assert.equal(filtered[0].matchedField,field)
  }
  assert.equal(filterSessionRows(rows,'阿月',true)[0].matchedField,undefined)
  assert.equal(filterSessionRows(rows,'does-not-exist').length,0)
})
test('metadata-only updates propagate and partial status loads do not flicker',()=>{
  const before=row('friend',30,{isFolded:true,isMuted:true})
  assert.equal(mergeSessionStatus(before,row('friend',30)),before)
  for(const [key,value] of Object.entries({isMuted:false,isFolded:false,lastMsgSender:'a',lastSenderDisplayName:'b',selfAccountId:'c'})) {
    assert.equal(mergeSessionStatus(before,row('friend',30,{[key]:value}))[key],value)
  }
})
test('shared sampling scratch buffer retains exact mean and both luminance percentiles',()=>{
  const count=48*16, scratch=new Float64Array(count), pixels=new Uint8ClampedArray(count*4*3)
  for(let seed=0;seed<30;seed++){
    let x=seed
    for(let i=0;i<pixels.length;i++) { x=(Math.imul(1664525,x)+1013904223)>>>0; pixels[i]=seed ? x>>>24 : 0 }
    for(let band=0;band<3;band++){
      const lumas=[],sums=[0,0,0]
      for(let j=0;j<count;j++){
        const i=(j+band*count)*4
        lumas.push(.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2])
        for(let c=0;c<3;c++) sums[c]+=pixels[i+c]
      }
      lumas.sort((a,b)=>a-b)
      assert.deepEqual(summarizeBand(pixels,band,scratch),{mean:sums.map(v=>v/count),
        darkTail:lumas[Math.floor(count*.15)],lightTail:lumas[Math.floor(count*.85)]})
    }
  }
})
test('fallback stream rejects late arrivals and releases active tracks when hidden or removed',async()=>{
  let change,requests=0,stops=0,resolve
  const document={hidden:true,addEventListener(_,fn){change=fn},removeEventListener(){change=null}}
  const {watchVisibleBackdrop}=load('pages/useNotificationStream',document)
  const updates=[]
  const stop=watchVisibleBackdrop(()=>{requests++;return new Promise(r=>{resolve=r})}, v=>updates.push(v))
  const stream={getTracks:()=>[{stop(){stops++}}]}
  assert.equal(requests,0)
  document.hidden=false; change(); change()
  assert.equal(requests,1)
  document.hidden=true; change()
  document.hidden=false; change()
  resolve(stream); await Promise.resolve()
  assert.equal(stops,1);assert.equal(requests,2);assert.equal(updates.length,0)
  resolve(stream); await Promise.resolve()
  assert.equal(updates[0],stream)
  document.hidden=true; change()
  assert.equal(stops,2);assert.equal(updates.at(-1),null)
  document.hidden=false; change()
  stop(); resolve(stream); await Promise.resolve()
  assert.equal(stops,3);assert.equal(change,null);assert.equal(updates.length,2)
})
const {freshTimer,timerView,restoreTimer,toggleTimer}=load('utils/islandTimer')
test('countdown is based on elapsed time, survives sleep and session reload, restarts after finishing',()=>{
  const start=toggleTimer(freshTimer(1),1000)
  assert.equal(timerView(start,1000).text,'01:00')
  assert.equal(timerView(start,2001).text,'00:59')
  const paused=toggleTimer(start,10250)
  assert.equal(timerView(paused,500000).text,'00:51')
  const resumed=toggleTimer(restoreTimer(JSON.stringify(paused)),20000)
  assert.equal(timerView(resumed,70749).text,'00:01')
  assert.equal(timerView(resumed,70750).done,true)
  assert.equal(timerView(resumed,200000).text,'00:00')
  assert.equal(timerView(toggleTimer(resumed,200000),200000).text,'01:00')
  assert.deepEqual(restoreTimer('bad'),freshTimer())
  assert.deepEqual(restoreTimer('{"minutes":-1,"startedAt":null,"elapsed":0}'),freshTimer())
})
test('stopwatch handles long intervals, pause/resume and clock adjustments',()=>{
  const start=toggleTimer(freshTimer(0),1000)
  assert.equal(timerView(start,12).text,'00:00')
  assert.equal(timerView(start,3601000).text,'1:00:00')
  const paused=toggleTimer(start,6100)
  assert.equal(timerView(paused,20000).text,'00:05')
  const resumed=toggleTimer(paused,20600)
  assert.equal(timerView(resumed,21500).text,'00:06')
})

const {parseLrc,lyricIndex,songTime,trackKey}=load('utils/islandLyrics')
test('local LRC supports multi-stamps, hundredths, translated lines and safe text',()=>{
  const {lines}=parseLrc('\uFEFF[ar:example]\n[offset:+200]\n[00:01.5][00:05.200]A\n[00:01.50]B\n[00:03.70]\n[00:09.201]<00:09.30>END')
  assert.deepEqual(lines,[{ms:1300,text:'A / B'},{ms:3500,text:''},{ms:5000,text:'A'},{ms:9001,text:'END'}])
  for (const [ms,i] of [[0,-1],[1299,-1],[1300,0],[3500,1],[7300,2],[9401,3],[1500,0]]) {
    assert.equal(lyricIndex(lines,ms),i)
  }
  assert.throws(()=>parseLrc('[00:72.50]bad'))
  assert.throws(()=>parseLrc('[00:01.00]'.repeat(6100)+'A'))
  assert.equal(parseLrc('[00:00.1]<img onerror=bad>').lines[0].text,'<img onerror=bad>')
})
test('system time is extrapolated only while playing and follows pause, seek, track and rate changes',()=>{
  const music={playing:true,rate:1.5,duration:14000,position:10000,updated:1000}
  assert.equal(songTime(music,2000),11500)
  assert.equal(songTime({...music,playing:false},5000),10000)
  assert.equal(songTime(music,12000),14000)
  assert.equal(songTime({...music,position:20,updated:12000},12000),20)
  assert.notEqual(trackKey({title:'a',artist:'one'}),trackKey({title:'a',artist:'two'}))
})

const {lyricClock, lyricLimit, adjacentLyric} = load('utils/islandLyrics')
test('manual LRC follows a clock through interruptions and keeps a paused position',()=>{
  const anchor = {key:'example', at:12300, from:1000}
  assert.deepEqual(lyricClock(anchor, 'example', 9500, 50000), {position:20800, running:true})
  assert.deepEqual(lyricClock({...anchor,from:null}, 'example', 9500, 50000), {position:12300, running:false})
  assert.deepEqual(lyricClock(anchor, 'example', 1, 50000), {position:12300, running:true})
})
test('a different song never inherits the manual clock and the final cue stops the timer',()=>{
  const anchor = {key:'example', at:12300, from:1000}
  const limit = lyricLimit(parseLrc('[00:01.70]A\n[00:16.00]B'))
  assert.equal(limit,20000)
  assert.deepEqual(lyricClock(anchor, 'another', 4000, limit), {position:0, running:false})
  assert.deepEqual(lyricClock(null, 'example', 9000, limit), {position:0, running:false})
  assert.deepEqual(lyricClock(anchor, 'example', 9000, limit), {position:limit, running:false})
})
test('line controls skip instrumental markers and account for a prior timing correction',()=>{
  const sheet = {...parseLrc('[00:01.00]A\n[00:04.00]\n[00:07.00]B'),shift:500}
  assert.equal(adjacentLyric(sheet,-1,1),500)
  assert.equal(adjacentLyric(sheet,0,1),6500)
  assert.equal(adjacentLyric(sheet,2,-1),500)
  assert.equal(adjacentLyric(sheet,2,1),null)
  assert.equal(adjacentLyric(sheet,0,-1),null)
})

test('a detached display releases the popup overlay and stale events cannot stop the next stream',async()=>{
  let change,stops=0
  const document={hidden:false,addEventListener(_,fn){change=fn},removeEventListener(){change=null}}
  const {watchVisibleBackdrop}=load('pages/useNotificationStream',document)
  const make=()=>Object.assign(new EventTarget(),{getTracks:()=>[{stop(){stops++}}]})
  const a=make(),b=make(),queue=[a,b],updates=[]
  const close=watchVisibleBackdrop(async()=>queue.shift(),v=>updates.push(v))
  await Promise.resolve()
  a.dispatchEvent(new Event('inactive'))
  assert.deepEqual(updates,[a,null])
  document.hidden=true;await change()
  document.hidden=false;await change()
  a.dispatchEvent(new Event('inactive'))
  assert.deepEqual(updates,[a,null,b])
  assert.equal(stops,1)
  close();b.dispatchEvent(new Event('inactive'))
  assert.equal(stops,2);assert.equal(updates.length,3)
})

test('literal highlights including regex punctuation, pasted IDs, and Unicode boundaries',()=>{
  for(const keyword of ['[','(','+','.*','|','\\','{','?','a+b','(星)','🌙']) {
    const name='小夏'+keyword+'去旅行'+keyword
    assert.deepEqual(sessionExcerpt(name,' '+keyword+' ',false).parts,['小夏',keyword,'去旅行',keyword,''])
  }
  assert.equal(sessionExcerpt('aBcDef','bCd',false).parts[1],'BcD')
  assert.deepEqual(sessionExcerpt('xxx','  ',true).parts,['xxx'])
  const emoji=sessionExcerpt('🌙1234567关键字'+'a'.repeat(14)+'🌙'+'Z'.repeat(40),'关键字',true)
  assert.equal(emoji.parts[0],'🌙1234567')
  assert.equal(emoji.parts[2],'a'.repeat(14)+'🌙')
  assert.equal(emoji.suffix,'…')
})
test('search cache sees renames, aliases, folded rows and the displayed subscriptions entry',()=>{
  const friend={username:'user5',displayName:'旧名',alias:'ALIAS'}
  const {visible,folded}=buildSessionIndex([friend,row('placeholder_foldgroup',4,{isFolded:true}),row('group',3,{isFolded:true})])
  assert.equal(filterSessionRows(visible,'旧名').length,1)
  friend.displayName='新名';friend.alias='云朵'
  assert.equal(filterSessionRows(visible,'旧名').length,0)
  assert.equal(filterSessionRows(visible,'云朵')[0].matchedField,'alias')
  assert.equal(filterSessionRows(visible,'服务号')[0].username,'official_accounts_virtual')
  assert.deepEqual(folded.map(x=>x.username),['group'])
})
test('session label boundaries, year change, and ms time normalization',()=>{
  const {formatSessionTime:label,nextSessionLabelAt:due}=load('utils/sessionTime')
  const base=new Date(2026,6,1,10,0,0,0).getTime()
  const t=base/1000
  for(const [age,text,delta] of [[0,'刚刚',60000],[59999,'刚刚',60000],[60000,'1分钟前',120000],[3599999,'59分钟前',3600000],[3600000,'1小时前',7200000],[86399999,'23小时前',86400000]]) {
    assert.equal(label(t,base+age),text)
    assert.equal(due(t,base+age),base+delta)
  }
  const nextYear=new Date(2027,0,1).getTime()
  assert.equal(due(t,base+86400000),nextYear)
  assert.equal(label(t,nextYear-1),'7/1')
  assert.equal(label(t,nextYear),'2026/7/1')
  assert.equal(due(t,nextYear),Infinity)
  assert.equal(label(0,base),'')
  const {sessionActivityTime}=load('../shared/chatSessionOrder')
  assert.equal(sessionActivityTime({lastTimestamp:base}),t)
  assert.equal(sessionActivityTime({sortTimestamp:base}),t)
})
test('all visible session clocks share a timer and release it on hiding and unmount',()=>{
  const source=buildSync({entryPoints:[path.resolve(__dirname,'../src/utils/sessionTime.ts')],platform:'node',bundle:true,format:'cjs',write:false}).outputFiles[0].text
  const m={exports:{}}, listeners={}, timers=new Map()
  let now=1700000000000,calls=0,id=0
  class FakeDate extends Date {static now(){return now}}
  const target={hidden:false,addEventListener(type,fn){listeners[type]=fn},removeEventListener(type){delete listeners[type]}}
  const set=(f,ms)=>{timers.set(++id,{f,ms});return id}
  new Function('module','exports','document','window','Date','setTimeout','clearTimeout',source)(m,m.exports,target,target,FakeDate,set,k=>timers.delete(k))
  const off=Array.from({length:50},(_,n)=>m.exports.subscribeSessionTime(now/1000-n,()=>calls++))
  assert.equal(timers.size,1)
  const first=[...timers.values()][0]
  assert.equal(first.ms,11000)
  now+=first.ms;timers.clear();first.f()
  assert.equal(calls,1)
  target.hidden=true;listeners.visibilitychange()
  assert.equal(timers.size,0)
  now+=3600000;target.hidden=false;listeners.visibilitychange()
  assert.equal(calls,51)
  assert.equal(timers.size,1)
  off.forEach(fn=>fn())
  assert.equal(timers.size,0)
  assert.deepEqual(listeners,{})
})

test('stale virtual entries inherit real counts, preserve pinned state and exclude themselves',()=>{
  const placeholder=row('placeholder_foldgroup',10,{isPinned:true,isFolded:true,unreadCount:0})
  const supplied=row('official_accounts_virtual',5,{unreadCount:0})
  const {visible,folded}=buildSessionIndex([placeholder,supplied,row('gh_cloud',25,{unreadCount:34}),
    row('alpha',30,{isFolded:true,unreadCount:10}),row('beta',26,{isFolded:true,unreadCount:4})])
  assert.equal(visible.length,2)
  assert.equal(folded.length,2)
  assert.equal(visible[0].isPinned,true)
  assert.equal(visible[0].lastTimestamp,30)
  assert.equal(visible[0].unreadCount,14)
  assert.equal(visible[1].unreadCount,34)
  assert.equal(filterSessionRows(visible,'折叠的聊天')[0].username,placeholder.username)
  assert.equal(placeholder.unreadCount,0)
  assert.equal(buildSessionIndex([placeholder]).visible[0],placeholder)
  const huge='['.repeat(100000)
  assert.deepEqual(sessionExcerpt(huge,huge,false).parts,[huge])
})
