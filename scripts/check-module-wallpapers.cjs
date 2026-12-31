// Synthetic profiles only. Run from the repository root with playwright-core available.
const {chromium}=require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const {buildSync}=require('esbuild')
const assert=require('node:assert/strict')
const path=require('node:path')
const code=buildSync({stdin:{contents:`import {createRoot} from 'react-dom/client'
import Editor,{CustomAppearanceController,CustomStyleCards,selectBuiltInStyle} from './src/components/CustomAppearance'
const root=createRoot(document.querySelector('#app'))
function render(){root.render(<><CustomAppearanceController path={location.hash.slice(1)||'/'}/><div className="interface-style-picker" role="radiogroup"><CustomStyleCards/></div><button id="builtin" onClick={selectBuiltInStyle}>内置</button><Editor/><div className="main-layout"><main className="content"/></div></>)};addEventListener('hashchange',render);render()`,resolveDir:process.cwd(),loader:'tsx'},define:{'process.env.NODE_ENV':'"production"'},loader:{'.scss':'empty'},bundle:true,write:false,platform:'browser',jsx:'automatic'}).outputFiles[0].text
const css=['src/styles/interface-style.scss','src/components/CustomAppearance.scss'].map(f=>require('sass').compile(f).css).join('\n')
;(async()=>{
const browser=await chromium.launch({channel:'msedge',headless:true})
try {
const page=await browser.newPage({viewport:{width:1280,height:840}})
page.setDefaultTimeout(6500)
const errors=[]
page.on('pageerror',err=>errors.push(err.message))
await page.route('http://localhost/**',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html data-mode="light"><body><div id="app"></div></body></html>'}))
await page.route('http://localhost/starlight.webp',r=>r.fulfill({path:'public/starlight.webp',contentType:'image/webp'}))
async function boot(){
 await page.goto('http://localhost/')
 await page.addStyleTag({content:'*{box-sizing:border-box}body{font:14px system-ui;color:var(--text-primary);background:var(--bg-primary)}:root{--bg-primary:#edf1fa;--card-bg:#fff;--bg-secondary:white;--text-primary:#121f31;--text-secondary:#54627e;--primary:#45699e;--border-color:#d2ddea;--bg-hover:#e4e7f1;--bg-tertiary:#edf3ff}button,input,select{font:inherit}'+css})
 await page.addScriptTag({content:code})
}
await boot()
await page.waitForSelector('.custom-editor')
assert.equal(await page.locator('.personal-card').count(),0,'a placeholder must not appear in the style gallery')
const click=name=>page.getByRole('button',{name,exact:true}).click()
await click('打开设计室')
await click('新建')
await page.getByLabel('方案名称').fill('星河来信')
await page.locator('.module-walls summary').click()
const options=await page.locator('.module-walls select option').evaluateAll(els=>els.map(e=>e.value))
assert(options.includes('chat')&&options.includes('ai-clone'))
const get=()=>page.evaluate(()=>{const st=JSON.parse(localStorage.getItem('ooo.appearance.1'));return st.profiles[st.slot]})
for(const id of options){
 await page.locator('.module-walls select').selectOption(id)
 await page.locator('.module-walls input').setInputFiles(id==='chat'?'../cinema32/motion.mp4':'../cinema32/shots/analysis34.png')
 await page.waitForFunction(id=>{const st=JSON.parse(localStorage.getItem('ooo.appearance.1'));return !!st.profiles[st.slot].modules?.[id]?.photo},id)
}
const data=await get()
assert.equal(new Set(options.map(id=>data.modules[id].photo)).size,options.length)
assert.ok(data.modules.chat.photo.startsWith('motion:'))
assert.ok(data.modules['ai-clone'].photo.startsWith('still:'))
assert(!data.photo)
await boot()
await page.waitForSelector('.custom-editor')
assert.deepEqual((await get()).modules,data.modules)
for(const id of ['ai-clone','chat','relationship-analysis']){
 await page.evaluate(id=>location.hash='/'+id,id)
 await page.waitForTimeout(300)
 assert.equal(await page.evaluate(()=>document.documentElement.dataset.customModule),id)
 await page.waitForSelector(id==='chat'?'main.content video':'main.content img',{state:'attached'})
 await page.waitForFunction(()=>{const el=document.querySelector('main.content video, main.content img');return el&&(el.naturalWidth||el.videoWidth)>0})
}
console.log('PASS independent assignments, MP4, static files, reload, route switching',options.length)
// Hold a real image decode, create a new slot, then finish the old import.
// A stale closure used to replace the entire profile list with its old copy.
await click('打开设计室')
await page.locator('.module-walls summary').click()
await page.evaluate(()=>{
 const original=window.createImageBitmap.bind(window)
 window.createImageBitmap=async(...args)=>{
   const img=await original(...args)
   return new Promise(done=>{window.releaseWallpaper=()=>done(img)})
 }
})
await page.locator('.module-walls input').setInputFiles('../cinema32/shots/analysis34.png')
await page.waitForFunction(()=>window.releaseWallpaper!==undefined)
await click('新建')
await page.getByLabel('方案名称').fill('新建方案')
await page.evaluate(()=>window.releaseWallpaper())
await page.waitForTimeout(700)
assert.equal((await get())?.name,'新建方案')
assert.equal(await page.getByLabel('我的方案').locator('option').count(),3)
assert.ok(!(await get()).photo)
await boot()
await page.waitForSelector('.custom-editor')
assert.equal((await get()).name,'新建方案')
console.log('PASS unfinished image decode never replaces a newer slot')
assert.deepEqual(errors,[])
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
