// Exercise the real renderer rows in an isolated browser, without Electron, an account or network access.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { buildSync } = require('esbuild')
const sass = require('sass')
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core')

const root = path.resolve(__dirname, '..')
const source = fs.readFileSync(path.join(root, 'src/pages/ChatPage.tsx'), 'utf8')
const start = source.indexOf('const HighlightText = React.memo')
const end = source.indexOf('function ChatPage(', start)
assert.ok(start >= 0 && end > start, 'Update the ChatPage session component extraction boundaries')
const components = source.slice(start, end)
for (const name of ['HighlightText', 'SessionTimestamp', 'SessionItem']) {
  assert.ok(components.includes('const ' + name + ' = React.memo'), 'Missing ' + name)
}
function extract(re) {
  const found = source.match(re)
  assert.ok(found,'Update ChatPage extraction for '+re)
  return found[0]
}
const hitLimit = extract(/const GLOBAL_MSG_PER_SESSION_LIMIT = \d+/)
const hitGroups = extract(/const groupedGlobalMsgResults = useMemo\([\s\S]*?\}, \[globalMsgResults\]\)/)
const renderHit = extract(/const renderGlobalHit = [\s\S]*?^  \}/m)
const hitPanel = extract(/<div className="global-msg-search-results"[\s\S]*?^          <\/div>/m)
assert.match(hitPanel,/<Virtuoso\b/)
const bundle = buildSync({
  stdin: { resolveDir:root, loader:'tsx', contents:`
    import React, {useCallback,useMemo} from 'react'
    import {createRoot} from 'react-dom/client'
    import {flushSync} from 'react-dom'
    import {AlertCircle,BellOff,Loader2,MessageSquare,Newspaper,Pin} from 'lucide-react'
    import {Virtuoso} from 'react-virtuoso'
    import {sessionActivityTime,compareChatSessions} from './shared/chatSessionOrder'
    import {displayNameOrFallback} from './src/utils/displayName'
    import {buildSessionIndex,filterSessionRows,sessionExcerpt,OFFICIAL_ACCOUNTS_VIRTUAL_ID} from './src/utils/sessionSearch'
    import {formatSessionTime,subscribeSessionTime} from './src/utils/sessionTime'
    const Avatar = ({size}) => <span style={{width:size,height:size,flexShrink:0}}/>
    ${components}
    const root = createRoot(document.querySelector('#app'))
    window.clicks = []
    const select = row => window.clicks.push(row.username)
    window.show = (rows,keyword,foldedView,selected) => {
      const {visible,folded} = buildSessionIndex(rows)
      const filtered = filterSessionRows(foldedView ? folded.sort(compareChatSessions) : visible,keyword,foldedView)
      flushSync(() => root.render(filtered.map(row =>
        <SessionItem key={row.username} session={row} isActive={selected===row.username}
          searchKeyword={keyword} onSelect={select}/>
      )))
    }
    window.unmount = () => root.unmount()
    ${hitLimit}
    function Results({count,width,globalMsgQuery}) {
      const globalMsgSearchError=null,globalMsgSearching=false,globalMsgSearchPhase='done'
      const globalMsgResults=[],sessionLookupMap=new Map(),pendingInSessionSearchRef={current:null}
      for(let i=0;i<count;i++){
        const id = 'session-'+i
        if(i!==1) sessionLookupMap.set(id,{username:id,displayName:'示例'+i+' / '+'晚霞与月亮'.repeat(10)})
        const n=i===0||i===count-1?10:i===2?2:1
        for(let j=0;j<n;j++) globalMsgResults.push({
          sessionId:id,localId:j+1,content:'约定'+globalMsgQuery+'的那一天'+'星空'.repeat(25),
          createTime:(1782871200-j)*(i===count-1?1000:1)
        })
      }
      const handleSelectSession = row => window.clicks.push({id:row.username,...pendingInSessionSearchRef.current})
      ${hitGroups}
      ${renderHit}
      return <div className="chat-page">
        <div className="session-sidebar" style={{width,minWidth:width,maxWidth:width}}>
          ${hitPanel}
        </div>
      </div>
    }
    window.results = (count,width,word)=>flushSync(()=>root.render(
      <Results count={count} width={width} globalMsgQuery={word}/>
    ))
  ` },
  define:{ 'process.env.NODE_ENV':'"production"' },
  bundle:true, write:false, platform:'browser', jsx:'automatic'
}).outputFiles[0].text

async function globalHits(browser) {
  const page = await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',offline:true,viewport:{width:1060,height:704}})
  page.setDefaultTimeout(6500)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.setContent('<!doctype html><html lang="zh"><body><main id="app"></main></body></html>')
  const css = sass.compile(path.join(root,'src/pages/ChatPage.scss'),{logger:sass.Logger.silent}).css
  await page.addStyleTag({content:'*{box-sizing:border-box} body{margin:0;font:14px system-ui} #app{height:100vh}'+css})
  await page.addScriptTag({content:bundle})
  const show=(count,width=280,word='[海]+')=>page.evaluate(args=>window.results(...args),[count,width,word])
  const rows=page.locator('.search-results-list .session-item')
  const scroller=page.locator('.global-hit-scroll')
  await show(8)
  assert.equal(await rows.count(),8)
  assert.equal(await scroller.count(),0)
  assert.equal(await rows.nth(0).locator('.search-count').innerText(),'≥10')
  assert.equal(await rows.nth(2).locator('.search-count').innerText(),'2')
  assert.equal(await rows.nth(3).locator('.search-count').count(),0)
  assert.equal(await rows.nth(1).getAttribute('aria-disabled'),'true')
  assert.equal(await rows.nth(1).getAttribute('tabindex'),'-1')
  await rows.nth(1).dispatchEvent('click')
  await rows.nth(0).dispatchEvent('keydown',{key:'Enter',isComposing:true})
  assert.deepEqual(await page.evaluate(()=>window.clicks),[])
  await rows.nth(2).click()
  assert.deepEqual(await page.evaluate(()=>window.clicks.map(x=>x.id)),['session-2'])
  await show(9)
  await scroller.waitFor()
  await show(720)
  await page.waitForFunction(()=>{
    const el=document.querySelector('.global-hit-scroll')
    return el?.clientHeight>0 && el.scrollHeight>30000 && el.querySelectorAll('.session-item').length>=3
  })
  assert.equal(await page.locator('.search-phase-hint.done').innerText(),'720 个会话')
  assert.ok(await rows.count()<32)
  assert.equal(await rows.first().locator('.highlight').innerText(),'[海]+')
  const inspect=async()=>scroller.evaluate(el=>{
    const hits=[...el.querySelectorAll('.session-item')]
    const hit = hits.at(-1), name=hit.querySelector('.session-name')
    const outside=[el,...hits,...el.querySelectorAll('.session-content,.session-bottom,.session-top')]
      .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className)
    return {outside,count:hits.length,truncated:name.scrollWidth>name.clientWidth&&getComputedStyle(name).textOverflow==='ellipsis'}
  })
  const samples=[]
  for(const width of [280,384]) {
    await show(720,width)
    await page.waitForFunction(()=>{
      const el=document.querySelector('.global-hit-scroll')
      el.scrollTop=el.scrollHeight
      const last=el.querySelectorAll('.session-name')
      return last.length && last[last.length-1].textContent.startsWith('示例719 /') &&
        last[last.length-1].getBoundingClientRect().bottom<=el.getBoundingClientRect().bottom+1
    })
    const metrics=await inspect()
    assert.deepEqual(metrics.outside,[])
    assert.ok(metrics.truncated)
    assert.ok(metrics.count>1&&metrics.count<32)
    samples.push(metrics.count)
  }
  await rows.last().press('Enter')
  await rows.last().press('Space')
  const actions=await page.evaluate(()=>window.clicks.slice(1))
  assert.equal(actions.length,2)
  for(const hit of actions){
    assert.equal(hit.id,'session-719')
    assert.equal(hit.sessionId,hit.id)
    assert.equal(hit.keyword,'[海]+')
    assert.equal(hit.firstMsgTime,1782871200)
    assert.equal(hit.results.length,10)
  }
  await show(720,384,'新词')
  await page.waitForFunction(()=>document.querySelector('.global-hit-scroll .session-name')?.textContent.startsWith('示例0 /'))
  assert.equal(await rows.first().locator('.highlight').innerText(),'新词')
  await page.evaluate(()=>window.unmount())
  await page.close()
  assert.deepEqual(errors,[])
  console.log('PASS virtual global hits, 8/9 threshold, 720 results, bounded mounted rows',samples,'long names, count, keyboard and reset')
}

async function run() {
  const browser = await chromium.launch({channel:'msedge',headless:true})
  try {
    const page = await browser.newPage({locale:'zh-CN',timezoneId:'Asia/Shanghai',offline:true})
    const errors = []
    page.setDefaultTimeout(6000)
    page.on('pageerror', e => errors.push(e.message))
    const now = Date.UTC(2026, 6, 1, 2, 0, 0)
    await page.clock.install({time:new Date(now-60000)})
    await page.clock.pauseAt(new Date(now))
    await page.setContent('<!doctype html><html lang="zh"><body><main id="app"></main></body></html>')
    await page.addScriptTag({content:bundle})
    const time = now/1000
    const row = (username,lastTimestamp,extra={}) => ({username,lastTimestamp,unreadCount:0,summary:'合成会话',...extra})
    const sessions = [
      row('gh_sun',time-100,{unreadCount:1}), row('gh_rain',time-200,{unreadCount:4}),
      row('lake',time-90,{isFolded:true,unreadCount:98,summary:'傍晚散步'}),
      row('hill',time-80,{isFolded:true,unreadCount:2}),
      row('later',now-59000,{displayName:'小夏[🌙]+(雨).*\\',alias:'Test_Cloud'}),
      row('earlier',time-59,{displayName:'小岛',unreadCount:3,isMuted:true}),
      row('pinned',time-3599,{displayName:'纸飞机',isPinned:true})
    ]
    const show = (keyword='',folded=false,selected='',rows=sessions) =>
      page.evaluate(args=>window.show(...args), [rows,keyword,folded,selected])
    const ids = () => page.locator('.session-item').evaluateAll(items=>items.map(item=>item.dataset.sessionId))
    const text = selector => page.locator(selector).allTextContents()
    await show()
    assert.deepEqual(await ids(),['pinned','later','earlier','placeholder_foldgroup','official_accounts_virtual'])
    assert.equal(await page.getByRole('img',{name:'已置顶'}).count(),1)
    assert.deepEqual(await text('.unread-badge'),['3','99+','5'])
    assert.equal(await page.locator('.mute-icon').count(),1)
    assert.deepEqual(await text('.session-time'),['59分钟前','刚刚','刚刚','1分钟前','1分钟前'])
    const title = id=>page.locator('[data-session-id="'+id+'"] .session-time').getAttribute('title')
    assert.ok(await title('later'))
    assert.equal(await title('later'),await title('earlier'))
    await page.clock.fastForward(1000)
    assert.deepEqual(await text('.session-time'),['1小时前','1分钟前','1分钟前','1分钟前','1分钟前'])
    await page.evaluate(()=>{
      Object.defineProperty(document,'hidden',{value:true,configurable:true})
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await page.clock.fastForward(3600000)
    assert.deepEqual(await text('.session-time'),['1小时前','1分钟前','1分钟前','1分钟前','1分钟前'])
    await page.evaluate(()=>{
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    assert.deepEqual(await text('.session-time'),['2小时前','1小时前','1小时前','1小时前','1小时前'])
    await page.clock.resume()
    await page.keyboard.press('Tab')
    assert.equal(await page.locator(':focus').getAttribute('data-session-id'),'pinned')
    await page.keyboard.down('Enter')
    await page.keyboard.down('Enter')
    await page.keyboard.up('Enter')
    await page.getByRole('button',{name:'折叠的聊天'}).press('Space')
    await page.getByRole('button',{name:'订阅号/服务号'}).click()
    assert.deepEqual(await page.evaluate(()=>window.clicks),['pinned','placeholder_foldgroup','official_accounts_virtual'])
    await show('',false,'later')
    assert.deepEqual(await text('[aria-pressed=true] .session-name'),[sessions[4].displayName])
    await show('',true)
    assert.deepEqual(await ids(),['hill','lake'])
    await show('',true,'',[...sessions,row('placeholder_foldgroup',time,{isFolded:true})])
    assert.deepEqual(await ids(),['hill','lake'])
    await show('傍晚',true)
    assert.deepEqual(await ids(),['lake'])
    await show('服务号')
    assert.deepEqual(await ids(),['official_accounts_virtual'])
    for (const keyword of ['[','+','(雨)','.*','\\','🌙']) {
      await show(' '+keyword+' ')
      assert.deepEqual(await ids(),['later'])
      assert.deepEqual(await text('.session-name .highlight'),[keyword])
    }
    await show(' tEsT_cLoUd ')
    assert.deepEqual(await text('.session-summary .highlight'),['Test_Cloud'])
    await show('EARLIER')
    assert.deepEqual(await text('.session-summary .highlight'),['earlier'])
    await show('',false,'',[row('earlier',time-3600,{isPinned:true,unreadCount:101})])
    assert.deepEqual(await text('.unread-badge'),['99+'])
    assert.equal(await page.locator('.mute-icon').count(),0)
    await show('',false,'',[row('earlier',0,{sortTimestamp:now}),row('empty',0)])
    assert.deepEqual(await text('.session-time'),['1小时前','',''])
    assert.equal(await page.locator('.unread-badge').count(),0)
    await page.evaluate(()=>window.unmount())
    assert.deepEqual(errors,[])
    console.log('PASS session rows, pinned/folded/unread, keyboard, seconds/ms, live clock and literal name/alias/ID search')
    await page.close()
    await globalHits(browser)
  } finally { await browser.close() }
}
run().catch(error=>{ console.error(error); process.exitCode=1 })
