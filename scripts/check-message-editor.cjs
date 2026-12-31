// Real components with isolated synthetic values, no account or IPC connection.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')
const { buildSync } = require('esbuild')
const sass = require('sass')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const out = process.env.OOO_EDITOR_ARTIFACTS
if(out)fs.mkdirSync(out,{recursive:true})
const code = buildSync({ stdin: {contents:`
import {createRoot} from 'react-dom/client'
import {useState} from 'react'
import Edit from './src/pages/Chat/MessageEditDialog'
import LocalDateField from './src/components/LocalDateField'
import {AutomationTaskForm} from './src/pages/Export/components/Automation/AutomationTaskForm'
function Sample({mode}){
 const [time,setTime]=useState('2026-12-31T12:51:23')
 const [text,setText]=useState('明天见，记得带上相机。')
 const [visible,show]=useState(true)
 const [date,change]=useState('2024-02-29')
 if(mode==='auto') return <AutomationTaskForm basePayload={{sessionIds:['test']}} onSave={()=>{}} onCancel={()=>show(false)}/>
 if(mode==='date') return <div className="resources-page stream-rebuild"><div className="filters"><LocalDateField className="filter-date" value={date} onChange={change} label="开始日期"/></div></div>
 if(!visible) return <div>closed</div>
 return <Edit textMessage={mode==='text'} mode={mode==='fields'?'fields':'raw'} content={text} time={time}
   onTime={setTime} onContent={setText} onSave={()=>{window.saved=[time,text];show(false)}} saving={false}
   fields={[{tagName:'msg',key:'type',value:'1',type:'attr'},{key:'title',value:'项目进度',type:'node'}]}
   onField={()=>{}} switchMode={()=>{}} onClose={()=>show(false)}/>
}
const root=createRoot(document.querySelector('#app'))
let n=0
window.sample = mode=>root.render(<Sample mode={mode} key={++n}/>)
window.sample('text')
`, resolveDir:process.cwd(),loader:'tsx'}, define:{'process.env.NODE_ENV':'"production"'}, loader:{'.scss':'empty'}, bundle:true, write:false, platform:'browser', jsx:'automatic' }).outputFiles[0].text
const css = ['styles/main','pages/ChatPage','pages/ResourcesPage','pages/Export/components/Automation/Automation',
 'components/LocalDateField','pages/Chat/MessageEditDialog','styles/interface-style','styles/rhine-terminal',
 'styles/design-presets','styles/nature-styles','styles/editions','styles/starlight','styles/rounded'
].map(name=>sass.compile('src/'+name+'.scss',{logger:sass.Logger.silent}).css).join('\n')
const styles=['default','silicon','rhine-lab','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','moss','sunset','coast','liquid-glass']
;(async()=>{
const browser=await chromium.launch({channel:'msedge',headless:true})
try {
 const page=await browser.newPage({viewport:{width:820,height:680},locale:process.env.OOO_LOCALE||'zh-CN',reducedMotion:'reduce'})
 page.setDefaultTimeout(9000)
 const errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 await page.route('**/*',r=>r.abort())
 await page.setContent('<!doctype html><html data-mode="dark" data-interface-style="default" data-accent-theme="corundum-blue"><body><div id="app"></div></body></html>')
 await page.addStyleTag({content:css+'\nbody {background:var(--bg-primary);font:14px system-ui;} .resources-page.stream-rebuild {margin:0}'})
 await page.addScriptTag({content:code})
 const snap=async name=>{if(out)await page.screenshot({path:path.join(out,name+'.png')})}
 const edit=page.locator('.edit-message-modal'), field=page.locator('input[type=datetime-local]'), pop=page.locator('.local-date-panel')
 const trigger=page.locator('.ld-trigger')
 const sample=mode=>page.evaluate(name=>window.sample(name),mode)
 await edit.waitFor()
 await snap('edit')
 await trigger.click()
 await pop.waitFor()
 await snap('calendar')
 const measure=()=>page.evaluate(()=>{
   const el=document.querySelector('.edit-message-modal'),d=document.querySelector('.local-date-field'),p=document.querySelector('.local-date-panel')
   const fits=node=>{const r=node.getBoundingClientRect();return r.left>=-1 && r.top>=-1 && r.right<=innerWidth+1&&r.bottom<=innerHeight+1&&node.scrollWidth<=node.clientWidth+1}
   const save=getComputedStyle(el.querySelector('.btn-primary'))
   const L=s=>s.match(/[\d.]+/g).slice(0,3).map(n=>+n/255).map(n=>n<=0.04045?n/12.92:((n+.055)/1.055)**2.4).reduce((sum,v,i)=>sum+v*[.2126,.7152,.0722][i],0)
   let a=L(save.color),b=L(save.backgroundColor)
   return {ok:[el,d,p,el.querySelector('textarea'),el.querySelector('.message-edit-body')].every(fits),
     mode:getComputedStyle(d.querySelector('input')).colorScheme,bg:getComputedStyle(d).backgroundColor,
     ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),w:d.clientWidth,calendar:[p.clientHeight,p.scrollHeight]}
 })
 const theme=async(style,mode)=>page.evaluate(([s,m])=>{Object.assign(document.documentElement.dataset,{mode:m,interfaceStyle:s})},[style,mode])
 let count=0,minContrast=100
 for (const [width,height] of [[820,680],[1280,800],[380,540]]){
   await page.setViewportSize({width,height})
   await page.waitForTimeout(100)
   for(const mode of ['dark','light'])for(const style of styles){
     await theme(style,mode)
     await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))
     const m=await measure()
     if(m.ratio<4.5) console.log('contrast',mode,style,m.ratio.toFixed(2))
     minContrast=Math.min(minContrast,m.ratio)
     assert.ok(m.ok && m.mode===mode && (mode==='light'||m.bg!=='rgb(255, 255, 255)'),JSON.stringify({style,mode,width,m}))
     count++
   }
 }
 console.log('geometry',count,'minContrast',minContrast)
 assert.ok(minContrast>=4.5, 'Insufficient save button contrast')
 await page.setViewportSize({width:820,height:680})
 await theme('default','dark')
 await page.keyboard.press('Escape')
 await pop.waitFor({state:'hidden'})
 assert.equal(await field.inputValue(),'2026-12-31T12:51:23')
 await field.press('Alt+ArrowDown')
 await pop.waitFor()
 await page.keyboard.press('ArrowRight')
 await page.keyboard.press('Enter')
 await pop.locator('input').fill('07:04:09')
 await pop.locator('.ld-apply').click()
 assert.equal(await field.inputValue(),'2027-01-01T07:04:09')
 await page.locator('.message-time-reset').click()
 assert.equal(await field.inputValue(),'2026-12-31T12:51:23')
 await field.fill('2024-02-29T21:08:02')
 await page.locator('textarea').fill('二月的最后一天')
 await page.locator('.btn-primary').click()
 assert.deepEqual(await page.evaluate(()=>window.saved),['2024-02-29T21:08:02','二月的最后一天'])
 await theme('coast','light')
 await sample('text')
 await edit.waitFor()
 await snap('light')
 await field.fill('')
 assert.ok(await page.locator('.btn-primary').isDisabled())
 await page.keyboard.press('Escape')
 await edit.waitFor({state:'hidden'})
 await theme('default','dark')
 await sample('fields')
 await page.locator('.edit-xml-list').waitFor()
 await snap('xml')
 await page.locator('.btn-secondary').click()
 await sample('auto')
 const auto=page.locator('.automation-form-modal')
 await auto.waitFor()
 await auto.locator('label').filter({hasText:'指定第一次触发时间'}).click()
 await auto.locator('label').filter({hasText:'到指定时间后自动停止'}).click()
 assert.equal(await field.count(),2)
 await trigger.first().click()
 await pop.waitFor()
 await snap('automation')
 await pop.locator('input').fill('19:27')
 await pop.locator('.ld-apply').click()
 assert.ok((await field.first().inputValue()).endsWith('T19:27'))
 await trigger.last().click()
 await pop.getByText('清空',{exact:true}).click()
 assert.equal(await field.last().inputValue(),'')
 await sample('date')
 await page.locator('input[type=date]').waitFor()
 await trigger.click()
 await pop.locator('[aria-label="2024-02-21"]').click()
 assert.equal(await page.locator('input[type=date]').inputValue(),'2024-02-21')
 await trigger.click()
 await pop.getByText('清空',{exact:true}).click()
 assert.equal(await page.locator('input[type=date]').inputValue(),'')
 assert.deepEqual(errors,[])
 console.log('PASS keyboard, cancellation, restore, editable seconds, date-only clear and automation minutes')
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
