// Real React effects, synthetic storage and a local IPC stub. No WeChat access.
const assert=require('node:assert/strict')
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const {buildSync}=require('esbuild')
const bundle=buildSync({stdin:{contents:`
import {createRoot} from 'react-dom/client'
import Editor,{CustomAppearanceController,selectBuiltInStyle} from './src/components/CustomAppearance'
import Composer from './src/components/WeChatComposer'
createRoot(document.querySelector('#app')).render(<><CustomAppearanceController/>
<Composer session="test" name="合成测试"/><button id="off" onClick={selectBuiltInStyle}>off</button><Editor/></>)
`,resolveDir:process.cwd(),loader:'tsx'},define:{'process.env.NODE_ENV':'"production"'},loader:{'.scss':'empty'},bundle:true,write:false,platform:'browser',jsx:'automatic'}).outputFiles[0].text
;(async()=>{
 const browser=await chromium.launch({channel:'msedge',headless:true})
 try {
 const page=await browser.newPage()
 page.setDefaultTimeout(30000)
 const errors=[]
 page.on('pageerror',e=>errors.push(e.message))
 await page.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html data-mode="light" style="--primary: red !important"><body><div id="app"></div></body></html>'}))
 await page.goto('http://localhost/',{waitUntil:'domcontentloaded'})
 await page.evaluate(()=>{
   window.calls=[]; window.obscured=true
   Object.defineProperty(document,'hidden',{get:()=>window.obscured})
   window.electronAPI={config:{onChanged:()=>()=>{},get:async()=>true},wechatSender:{
     connect:async(session,select)=>{calls.push(select?'active':'probe');return {success:true,mode:'direct',token:'stub'}},
     status:async()=>({success:true}),disconnect:async()=>{},
     send:async()=>{calls.push('send');return {success:false,disconnected:true,error:'模拟提交失败'}}
   }}
 })
 await page.addScriptTag({content:bundle})
 await page.locator('textarea').first().fill('合成草稿')
 await page.waitForTimeout(250)
 assert.deepEqual(await page.evaluate(()=>calls),[])
 await page.evaluate(()=>{window.obscured=false;for(let i=0;i<5;i++)document.dispatchEvent(new Event('visibilitychange'))})
 await page.waitForFunction(()=>calls.includes('probe'))
 await page.locator('.composer-send').click()
 await page.waitForFunction(()=>calls.length>=4)
 assert.deepEqual(await page.evaluate(()=>calls),['probe','active','send','probe'])
 assert.equal(await page.locator('textarea').first().inputValue(),'合成草稿')
 assert((await page.locator('.wechat-composer').innerText()).includes('模拟提交失败'))
 await page.getByRole('button',{name:'打开设计室',exact:true}).click()
 await page.getByRole('button',{name:'新建',exact:true}).click()
 await page.waitForSelector('.ce-sliders input')
 const measured=await page.evaluate(async()=>{
   let writes=0, edits=0
   const original=Storage.prototype.setItem, css=CSSStyleDeclaration.prototype.setProperty
   Storage.prototype.setItem=function(k,v){if(k==='ooo.appearance.1')writes++;return original.call(this,k,v)}
   CSSStyleDeclaration.prototype.setProperty=function(...args){if(this===document.documentElement.style)edits++;return css.apply(this,args)}
   const el=document.querySelector('.ce-sliders input[aria-label="聊天底色不透明度"]')
   const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set
   for(let i=1;i<=40;i++){
     set.call(el,String(i));el.dispatchEvent(new Event('input',{bubbles:true}));await Promise.resolve()
   }
   const before=writes
   window.dispatchEvent(new Event('pointerup'))
   const data=JSON.parse(localStorage.getItem('ooo.appearance.1'))
   return {before,writes,edits,value:data.profiles[data.slot].chatAlpha}
 })
 console.log(measured)
 assert.equal(measured.value,40)
 assert.equal(measured.before,0)
 assert.equal(measured.writes,1)
 assert(measured.edits<=100)
 await page.locator('#off').evaluate(el=>el.click())
 await page.waitForFunction(()=>document.documentElement.style.getPropertyValue('--primary').trim()==='red')
 assert.deepEqual(errors,[])
 console.log('PASS hidden draft, no duplicate submission, error retention, batched writes, CSS restore')
 } finally {await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1})
