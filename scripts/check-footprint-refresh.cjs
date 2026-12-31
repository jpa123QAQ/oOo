const {test} = require('node:test'), assert = require('node:assert/strict')
const {transformSync}=require('esbuild'), {parseHTML}=require('linkedom')
const {window,document}=parseHTML('<html><body><div id="fixture"></div></body></html>')
global.window=window; global.document=document
global.IS_REACT_ACT_ENVIRONMENT=true
const React=require('react'),{act}=React,{createRoot}=require('react-dom/client')
const src=require('node:fs').readFileSync(require('node:path').resolve(__dirname,'../src/pages/MyFootprintPage.tsx'),'utf8')
const js=transformSync(src,{loader:'tsx',jsx:'automatic',format:'cjs'}).code
test('footprint starts busy and refresh includes new messages up to the new wall clock',async()=>{
  let now=new Date(2026,3,15,12).getTime()
  class Clock extends Date{constructor(...args){super(...(args.length?args:[now]))}}
  const page={exports:{}}
  new Function('require','module','Date',js)(id=>id==='react-router-dom'?{useNavigate:()=>()=>{}}:id.startsWith('.')?()=>null:require(id),page,Clock)
  const calls=[]
  window.electronAPI={chat:{getMyFootprintStats:(begin,end)=>new Promise(done=>calls.push({begin,end,done}))}}
  const root=createRoot(document.querySelector('#fixture'))
  try{
    await act(async()=>root.render(React.createElement(page.exports.default)))
    assert.ok(document.querySelector('.footprint-loading'))
    assert.ok(!document.querySelector('.footprint-timeline'))
    await act(async()=>calls[0].done({success:false,error:'fixture'}))
    now+=120000
    await act(async()=>document.querySelector('.toolbar-actions button').click())
    assert.equal(calls[1].begin,calls[0].begin)
    assert.equal(calls[1].end,calls[0].end+120)
    now+=86400000
    await act(async()=>window.dispatchEvent(new window.Event('accountId-changed')))
    assert.notEqual(calls[2].begin,calls[1].begin)
    await act(async()=>calls[1].done({success:false,error:'stale'}))
    assert.ok(!document.body.textContent.includes('stale'))
    await act(async()=>calls[2].done({success:false,error:'current'}))
    assert.ok(document.body.textContent.includes('current'))
  } finally {await act(async()=>root.unmount())}
})
