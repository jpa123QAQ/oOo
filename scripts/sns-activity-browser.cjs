// Isolated in-memory account with synthetic posts. Uses the actual parser, worker query and UI.
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const {buildSync}=require('esbuild')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const sass=require('sass')
const Module=require('node:module')
const out = process.env.OOO_ACTIVITY_ARTIFACTS
if(out) fs.mkdirSync(out,{recursive:true})
function load(name) {
 const file=path.join(__dirname,'../electron/services',name+'.ts'), m=new Module(file,module)
 m.filename=file
 m.paths=module.paths
 m._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text,file)
 return m.exports
}
const {collectActivity}=load('snsActivity')
const {parseSnapshotRecord}=load('snapshotSns')
const records=[]
const users={summer:'小夏',jade:'青柠',autumn:'小夏',juniper:'山风',island:'岛屿',cloud:'云朵'}
function add(id,user,desc,seconds,like='',comment='',body='',at=0){
 const name=u=>'<username>'+u+'</username><nickname>'+users[u]+'</nickname>'
 const content='<root><TimelineObject><id>'+id+'</id>'+name(user)+'<createTime>'+seconds+'</createTime><contentDesc>'+desc+'</contentDesc></TimelineObject>'+
 (like?'<LikeUserList><LikeUser>'+name(like)+(at?'<create_time>'+at+'</create_time>':'')+'</LikeUser></LikeUserList>':'')+
 (comment?'<commentList><comment>'+name(comment)+'<commentId>9</commentId><createTime>'+(at||seconds+100)+'</createTime><content>'+body+'</content></comment></commentList>':'')+'</root>'
 records.push(parseSnapshotRecord({content,tid:id}))
}
const t=Date.UTC(2026,10,6,9,30)/1000
add(1,'summer','日落之前，赶上了最后一班渡轮。',t,'jade','juniper','这片海在哪儿？')
add(2,'jade','海边的小店开门了，明天见。',t-2000,'summer','summer','还在老地方吗？',t+600)
add(3,'autumn','星星和路灯一起亮了。',t-6000,'summer')
add(4,'summer','和朋友一起去海边散步。',t-86400,'cloud','island','晚霞好漂亮！',t-84000)
add(5,'juniper','没有署名的记录','1700000000','autumn')
for(let i=6;i<53;i++)add(i,'summer','第 '+(i-5)+' 天的咖啡日记',t-i*86400)
const code=buildSync({stdin:{contents:"import {createRoot} from 'react-dom/client';import {useState} from 'react';import {FriendActivity} from './src/components/Sns/FriendActivity';function Demo(){const [target,onTarget]=useState(null),[tick,set]=useState(0); window.pulse=()=>set(n=>n+1);return <div className='sns-title-actions'><FriendActivity contacts={window.people} loading={false} target={target} onTarget={onTarget} pulse={tick}/></div>} const root=createRoot(document.querySelector('#app'));let i=0;window.mount=()=>root.render(<Demo key={++i}/>);window.mount()",resolveDir:process.cwd(),loader:'tsx'},define:{'import.meta.env.BASE_URL':'"/"','process.env.NODE_ENV':'"production"'},loader:{'.scss':'empty','.png':'empty','.svg':'empty'},bundle:true,write:false,platform:'browser',jsx:'automatic'}).outputFiles[0].text
const css=['styles/main','pages/SnsPage','components/Sns/SnsPostItem','components/Sns/FriendActivity','styles/interface-style','styles/rhine-terminal','styles/design-presets','styles/nature-styles','styles/editions','styles/starlight','styles/rounded'].map(name=>sass.compile('src/'+name+'.scss',{logger:sass.Logger.silent}).css).join('\n')
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try {
 const page=await browser.newPage({viewport:{width:1040,height:802},reducedMotion:'reduce'})
 await page.clock.setFixedTime(new Date((t+6400)*1000))
 const errors=[]
 let delay=false,fail=false
 page.setDefaultTimeout(6500)
 page.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 await page.route('**/*',route=>route.request().isNavigationRequest()?route.fulfill({contentType:'text/html',body:'<!doctype html><html data-mode="dark" data-theme="dark" data-interface-style="default" data-accent-theme="corundum-blue"><body><div id="app"></div></body></html>'}):route.abort())
 await page.exposeFunction('readActivity',async query=>{
   if(delay && query.selected==='summer') await new Promise(r=>setTimeout(r,550))
   if(fail) return {success:false,error:'simulated'}
   return collectActivity(records,query)
 })
 await page.exposeFunction('readPost',async(l,o,u,k,start)=>({success:true,timeline:records.map(r=>r.post).filter(p=>p.username===u[0]&&p.createTime===start)}))
 await page.goto('http://localhost:49152/')
 await page.addStyleTag({content:css+'\nbody{font:14px system-ui;background:var(--bg-primary)}'})
 await page.evaluate(people=>{
   window.account='demo'
   window.people=Object.entries(people).map(([username,displayName])=>({username,displayName}))
   window.electronAPI={config:{get:async k=>k==='myAccountId'?window.account:'sample-archive'},sns:{getFriendActivity:window.readActivity,getTimeline:window.readPost}}
 },users)
 await page.addScriptTag({content:code})
 const click=s=>page.locator(s).first().click()
 const visible=s=>page.locator(s).first().waitFor()
 const shot=async name=>{if(out)await page.screenshot({path:path.join(out,name+'.png')})}
 const friend=id=>page.locator('.fa-person').filter({has:page.locator('small',{hasText:id})}).click()
 await click('.fa-entry')
 await friend('summer')
 await visible('.fa-row')
 await click('.fa-follow')
 await visible('.fa-follow[aria-pressed=true]')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 await shot('activity-dark')
 assert.equal(await page.locator('.fa-row').count(),40)
 await click('[aria-label=下一页]')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.equal(await page.locator('.fa-row').count(),16)
 await click('[data-kind=like]')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.equal(await page.locator('.fa-row').count(),2)
 assert.match(await page.locator('.fa-stream').textContent(),/原帖/)
 await click('[data-kind=comment]')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.equal(await page.locator('.fa-row').count(),1)
 await click('.fa-row')
 await visible('.fa-original .sns-post-item')
 assert.equal(await page.locator('.fa-original .delete-btn,.fa-original .debug-btn').count(),0)
 await shot('original')
 await page.keyboard.press('Escape')
 await visible('.fa-stream')
 await click('[data-kind=commented]')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.equal(await page.locator('.fa-row').count(),2)
 await page.locator('.fa-filter input').fill('晚霞')
 await page.waitForFunction(()=>document.querySelectorAll('.fa-row').length===1)
 await click('[data-kind=all]')
 await page.locator('.fa-filter input').fill('')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 const styles=['default','silicon','rhine-lab','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','moss','sunset','coast','liquid-glass']
 let cases=0
 for(const [width,height] of [[1040,802],[780,622],[380,540]]) {
   await page.setViewportSize({width,height})
   for(const mode of ['dark','light']) for(const style of styles) {
     await page.evaluate(async([mode,interfaceStyle])=>{
       Object.assign(document.documentElement.dataset,{mode,theme:mode,interfaceStyle})
       await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))
     },[mode,style])
     const overflow=await page.evaluate(()=>[...document.querySelectorAll('.fa-dialog,.fa-kinds,.fa-filter,.fa-side,.fa-panel,.fa-stream,.fa-person-head,.fa-row,.fa-pages')].filter(el=>el.clientWidth+1<el.scrollWidth).map(el=>el.className))
     assert.deepEqual(overflow,[],[mode,style,width,overflow].join(' '))
     if(style==='default'&&mode==='light')await shot('activity-'+width)
     cases++
   }
 }
 console.log('layout',cases)
 await click('.fa-mobile')
 await page.locator('[aria-label=搜索朋友]').fill('autumn')
 await friend('autumn')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 // Her post, the like on it from summer, and her own like on another post.
 assert.equal(await page.locator('.fa-row').count(),3)
 assert.equal(await page.locator('[data-kind=comment] span').textContent(),'0')
 await page.keyboard.press('Escape')
 await page.setViewportSize({width:1040,height:802})
 await page.evaluate(()=>window.mount())
 await visible('.fa-entry svg[fill=currentColor]')
 await page.evaluate(()=>{window.legacyKey=Object.keys(localStorage).find(k=>k.startsWith('sns_friends_v1.'))})
 const stored=await page.evaluate(()=>JSON.stringify(localStorage))
 assert.ok(stored.includes('summer')&&!/海边|小夏|渡轮|sample-archive/.test(stored))
 add(88,'cloud','海边的新动态',t+5000,'summer','summer','几点出发？',t+5200)
 // A like with no timestamp belongs to an old post, well below the first page.
 add(89,'island','两年前的旅行',t-730*86400,'summer')
 await page.evaluate(()=>window.pulse())
 await visible('.fa-entry span')
 await click('.fa-entry')
 await visible('.fa-person i')
 await click('[data-scope=changed]')
 assert.equal(await page.locator('.fa-person').count(),1)
 await friend('summer')
 await visible('.fa-change-tag')
 assert.equal(await page.locator('.fa-person i').count(),1)
 await page.evaluate(()=>Object.assign(document.documentElement.dataset,{mode:'dark',theme:'dark',interfaceStyle:'default'}))
 await page.waitForTimeout(200)
 await shot('changes')
 await click('.fa-changes')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-row').count(),3)
 assert.match(await page.locator('.fa-stream').textContent(),/两年前的旅行/)
 // Keep the active button legible even when the mouse remains above it after a click.
 const contrast=await page.locator('.fa-changes').evaluate(button=>{
   const ctx=document.createElement('canvas').getContext('2d')
   function luminance(color) {
     ctx.clearRect(0,0,1,1)
     ctx.fillStyle=color
     ctx.fillRect(0,0,1,1)
     const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,v=>{
       const c=v/255
       return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4
     })
     return 0.2126*r+0.7152*g+0.0722*b
   }
   const style=getComputedStyle(button)
   const a=luminance(style.color),b=luminance(style.backgroundColor)
   return {hover:button.matches(':hover'),ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)}
 })
 assert.ok(contrast.hover && contrast.ratio>=4.5,JSON.stringify(contrast))
 console.log('Active hover contrast',contrast.ratio.toFixed(2))
 await shot('changes-only')
 await click('[data-days="7"]')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-row').count(),2)
 assert.equal(await page.locator('.fa-entry span').textContent(),'1')
 assert.doesNotMatch(await page.locator('.fa-stream').textContent(),/两年前的旅行/)
 await shot('last-week')
 await click('[data-days="30"]')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-row').count(),2)
 await click('[data-days="0"]')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-row').count(),3)
 await click('[data-kind=comment]')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-row').count(),1)
 await click('.fa-row')
 await visible('.fa-original')
 await page.keyboard.press('Escape')
 await visible('.fa-person i')
 await page.keyboard.press('Escape')
 await page.evaluate(()=>window.mount())
 await visible('.fa-entry span')
 await click('.fa-entry')
 await click('[data-scope=followed]')
 await friend('summer')
 await visible('.fa-change-tag')
 await page.setViewportSize({width:380,height:540})
 await shot('changes-narrow')
 await click('.fa-read')
 await page.locator('.fa-update').waitFor({state:'hidden'})
 await page.setViewportSize({width:1040,height:802})
 await page.locator('.fa-person i').waitFor({state:'hidden'})
 await click('[data-scope=all]')
 records.pop()
 await page.evaluate(()=>window.pulse())
 await visible('.fa-update')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.match(await page.locator('.fa-update').textContent(),/减少 1 条/)
 assert.equal(await page.locator('.fa-change-tag').count(),0)
 await click('.fa-read')
 await page.locator('.fa-update').waitFor({state:'hidden'})
 await friend('jade')
 delay=true
 await friend('summer')
 await page.waitForTimeout(120)
 await friend('autumn')
 await page.waitForTimeout(730)
 assert.equal(await page.locator('.fa-row').count(),3)
 assert.equal(await page.locator('.fa-person-head small').textContent(),'autumn')
 delay=false
 fail=true
 await click('[aria-label=刷新本地记录]')
 await visible('[role=alert]')
 fail=false
 await click('.fa-state button')
 await visible('.fa-row')
 await page.evaluate(()=>{window.account='another';window.mount()})
 await click('.fa-entry')
 await visible('.fa-person')
 await page.waitForTimeout(100)
 assert.equal(await page.locator('.fa-person [aria-label=已关注]').count(),0)
 await page.evaluate(()=>{window.account='demo';window.mount()})
 await visible('.fa-entry svg[fill=currentColor]')
 await click('.fa-entry')
 await friend('summer')
 await visible('.fa-follow[aria-pressed=true]')
 await click('.fa-follow')
 await page.waitForFunction(()=>!JSON.stringify(localStorage).includes('summer'))
 // Old bookmarks store only the digest. Do not treat every item as newly seen.
 await page.evaluate(()=>{
   localStorage.setItem(window.legacyKey, JSON.stringify([{username:'summer',stamp:'0'.repeat(32)}]))
   window.mount()
 })
 await visible('.fa-entry span')
 await click('.fa-entry')
 await friend('summer')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 assert.equal(await page.locator('.fa-change-tag').count(),0)
 await click('.fa-read')
 await page.locator('.fa-update').waitFor({state:'hidden'})
 assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem(window.legacyKey))[0].baseline.total),58)
 // Stepping between two updates should not clear either one.
 await friend('jade')
 await visible('.fa-stream[aria-busy=false] .fa-row')
 await click('.fa-follow')
 await visible('.fa-follow[aria-pressed=true]')
 add(90,'jade','春日来信',t+6000,'summer')
 await page.evaluate(()=>window.pulse())
 await visible('.fa-next')
 assert.equal(await page.locator('.fa-entry span').textContent(),'2')
 await click('[data-scope=changed]')
 await click('.fa-next')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-person-head small').textContent(),'summer')
 assert.equal(await page.locator('.fa-person i').count(),2)
 await click('[data-days="7"]')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 await page.locator('.fa-filter input').fill('春日')
 await page.waitForFunction(()=>document.querySelectorAll('.fa-row').length===1)
 await shot('two-friends')
 for (const width of [320,380,768,1040]) {
   await page.setViewportSize({width,height:width<400?560:720})
   assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.fa-update,.fa-dialog,.fa-person-head,.fa-filter,.fa-period,.fa-panel,.fa-kinds')].filter(el=>el.clientWidth+1<el.scrollWidth).map(el=>el.className)),[])
   if(width===320)await shot('two-small')
 }
 await click('.fa-next')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-person-head small').textContent(),'jade')
 assert.equal(await page.locator('.fa-filter input').inputValue(),'')
 assert.equal(await page.locator('[data-days="0"]').getAttribute('aria-pressed'),'true')
 await click('.fa-read')
 await page.locator('.fa-update').waitFor({state:'hidden'})
 assert.equal(await page.locator('.fa-entry span').textContent(),'1')
 await click('.fa-next')
 await visible('.fa-stream[aria-busy=false] .fa-change-tag')
 assert.equal(await page.locator('.fa-person-head small').textContent(),'summer')
 assert.equal(await page.locator('.fa-next').count(),0)
 console.log('PASS local date filters, two independent unread friends, next, 320–1040')
 assert.deepEqual(errors,[])
 console.log('PASS synthetic follow, filters, original, pagination, account isolation, rapid switching, change badge, error recovery and unfollow')
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
