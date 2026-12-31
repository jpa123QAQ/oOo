// Packaged renderer and model adapter checks, with an isolated synthetic account.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const { createHash } = require('node:crypto')
  const fs = require('node:fs')
  const http = require('node:http')
  const path = require('node:path')
  const restart = process.argv.includes('--rebuild-conversation-restart')
  const report = { passed: false, syntheticAccountOnly: true, realMessagesSent: 0, checks: [] }
  let win
  const requests = []
  const completedBatches = []
  let firstHistoryTimeout = !restart
  let failNextReply
  let redirectedPosts = 0
  const remote = new Set()
  const countRemote = (value, method) => {
    try {
      const url = new URL(value)
      if (['http:', 'https:'].includes(url.protocol) && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
        remote.add(method + ' ' + url.origin)
        return true
      }
    } catch {}
    return false
  }
  app.on('session-created', session => {
    session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (request, done) => {
      done({ cancel: countRemote(request.url, request.method) })
    })
  })
  const diagnostics = require('node:diagnostics_channel')
  diagnostics.subscribe('undici:request:create', ({ request }) => countRemote(request.origin, request.method))
  diagnostics.subscribe('http.client.request.start', ({ request }) => {
    const authority = request.getHeader('host')
    if (authority) countRemote((request.protocol || 'http:') + '//' + authority, request.method)
  })
  let partialAdvice = false
  const server = http.createServer((request, response) => {
    let raw = ''
    request.setEncoding('utf8')
    request.on('data', part => { raw += part })
    request.on('end', () => {
      try {
        if (request.url === '/unexpected') {
          redirectedPosts++
          response.writeHead(400).end('{}')
          return
        }
        assert.equal(request.url, '/v1/chat/completions')
        const body = JSON.parse(raw)
        const text = body.messages.findLast(message => message.role === 'user').content
        const prompt = JSON.parse(text)
        if (body.model === 'deepseek-v4-pro' && body.thinking?.type !== 'disabled') {
          response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            id:'reasoning', object:'chat.completion', created:1, model:body.model,
            choices:[{index:0, message:{role:'assistant',reasoning_content:'synthetic thinking',content:''},finish_reason:'length'}]
          }))
          return
        }
        if (prompt.excerpts && !partialAdvice) {
          partialAdvice = true
          response.writeHead(200, { 'Content-Type':'application/json' }).end(JSON.stringify({
            id:'partial', object:'chat.completion', created:1, model:body.model,
            choices:[{index:0,message:{role:'assistant',content:'{"reading":'},finish_reason:'length'}]
          }))
          return
        }
        if (prompt.excerpts) assert.ok(body.max_tokens >= 2300)
        requests.push(prompt)
        if (prompt.messages && firstHistoryTimeout) {
          firstHistoryTimeout = false
          setTimeout(() => response.writeHead(504, { 'Content-Type': 'application/json' }).end(JSON.stringify({
            error: { message: 'synthetic timeout', type: 'upstream_timeout' }
          })), 450)
          return
        }
        if (prompt.trigger && failNextReply) {
          const failure = failNextReply
          failNextReply = undefined
          if (failure === 'redirect') {
            response.writeHead(307, { Location: '/unexpected' }).end()
          } else if (failure === 'timeout') {
            response.writeHead(504, { 'Content-Type': 'application/json' }).end(JSON.stringify({
              error: { message: 'synthetic reply timeout', type: 'upstream_timeout' }
            }))
          } else {
            response.writeHead(429, { 'Content-Type': 'application/json' }).end(JSON.stringify({
              error: { message: 'fixture private value must stay out of the UI', type: 'rate_limit' }
            }))
          }
          return
        }
        const content = prompt.messages
          ? '对方常用简短的中文句子和问句，会顺着茶的话题接话。'
          : prompt.styleNotes
          ? prompt.trigger === 'proactive'
            ? (prompt.simulatedConversation.length ? '有空再接着说，晚点也可以呀。' : '今天喝到一壶很清的白茶，你今天怎么样？')
            : prompt.simulatedConversation.length > 2 ? '好呀，今天想从哪件事聊起？' : '那就先聊今天的小事吧。'
          : JSON.stringify({
          reading: '两边都在接话，近期有几句关于今天安排的交流。',
          replies: [{ label: '接住话题', text: '这壶茶闻起来是什么味道？' }, { label: '简单问候', text: '你今天泡的是什么茶？' }]
        })
        if (prompt.messages) completedBatches.push(prompt)
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
          id: 'synthetic-model', object: 'chat.completion', created: 1, model: 'test-model',
          choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 }
        }))
      } catch {
        response.writeHead(400).end('{}')
      }
    })
  })
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async (check, label) => {
    const deadline = Date.now() + (process.argv.includes('--rebuild-report-export-test') ? 90_000 : 35_000)
    while (Date.now() < deadline) {
      const result = await check()
      if (result) return result
      await pause(50)
    }
    throw Error('Timed out waiting for ' + label)
  }
  try {
    assert.equal(process.env.WEFLOW_SYNTHETIC_TEST, '1')
    await app.whenReady()
    win = await until(() => BrowserWindow.getAllWindows().find(item =>
      !item.isDestroyed() && item.webContents.getURL().includes('/dist/index.html')), 'production window')
    win.setSize(1360, 1040)
    win.webContents.setBackgroundThrottling(false)
    win.webContents.beginFrameSubscription(true, () => {})
    const js = code => win.webContents.executeJavaScript(code)
    const capture = async name => {
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
      await win.webContents.capturePage()
      await pause(820)
      fs.writeFileSync(path.join(profile, name), (await win.webContents.capturePage()).toPNG())
    }
    await until(() => js("location.hash === '#/home' && Boolean(document.querySelector('.studio-connection.online'))"), 'connected home')
    if (process.argv.includes('--rebuild-friend-activity-test')) {
      const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
      const present = selector => until(() => js('!!' + q(selector)), selector)
      const click = selector => js(q(selector) + '.click()')
      await js("window.electronAPI.config.set('theme','dark')")
      await js("location.hash='/sns'")
      await present('.fa-entry')
      await present('.sns-post-item')
      await capture('feed.png')
      const result=await js("window.electronAPI.sns.getFriendActivity({watched:['friend'],selected:'friend'})")
      assert.equal(result.success,true)
      assert.ok(result.counts.post>0)
      assert.equal(result.stamps[0].stamp.length,32)
      report.counts=result.counts
      report.checks.push('数据库工作线程在合成账号中读取发帖与互动')
      await click('.fa-entry')
      await present('.fa-person')
      const friend = "[...document.querySelectorAll('.fa-person')].find(x=>x.querySelector('small').textContent==='friend')"
      await until(()=>js('Boolean('+friend+')'),'synthetic friend')
      await js(friend+'.click()')
      await present('.fa-row')
      await click('.fa-follow')
      await present('.fa-follow[aria-pressed=true]')
      await capture('activity.png')
      await click('.fa-kinds [data-kind=post]')
      await present('.fa-row')
      await click('.fa-row')
      await present('.fa-original .sns-post-item')
      assert.equal(await js("document.querySelectorAll('.fa-original .delete-btn,.fa-original .debug-btn').length"),0)
      await capture('original.png')
      await click('.fa-back')
      await click('.fa-tools [aria-label=关闭特别关注]')
      await until(()=>js("!document.querySelector('.fa-dialog')"),'close activity')
      report.checks.push('切换发帖筛选、打开只读原帖和关闭面板')
      await js("location.hash='/home'")
      await until(()=>js("!document.querySelector('.fa-entry')"),'unmount activity')
      await js("location.hash='/sns'")
      await present('.fa-entry')
      await click('.fa-entry')
      await present('.fa-person')
      await until(()=>js('Boolean('+friend+')'),'saved friend')
      await js(friend+'.click()')
      await present('.fa-follow[aria-pressed=true]')
      await js("window.electronAPI.config.set('theme','light')")
      await present('.fa-row')
      await capture('activity-light.png')
      await click('.fa-follow')
      await present('.fa-follow[aria-pressed=false]')
      await click('.fa-tools [aria-label=关闭特别关注]')
      await present('.sns-post-item .author-name-trigger')
      await click('.sns-post-item .author-name-trigger')
      await present('.contact-sns-dialog-header-actions > .contact-sns-dialog-rank-btn')
      await click('.contact-sns-dialog-header-actions > .contact-sns-dialog-rank-btn')
      await present('.fa-row')
      assert.equal(await js("document.querySelectorAll('.contact-sns-dialog').length"),0)
      report.checks.push('关注跨页面恢复、取消关注、从个人朋友圈进入')
      await click('.fa-period [data-days="7"]')
      await present('.fa-stream[aria-busy=false] .fa-state')
      await click('.fa-period [data-days="0"]')
      await present('.fa-stream[aria-busy=false] .fa-row')
      await click('.fa-tools [aria-label=关闭特别关注]')
      report.checks.push('时间筛选通过进程通信生效，切回不限后重新显示记录')
      const hits=await js("window.electronAPI.chat.searchMessages('第二条',undefined,120,0)")
      assert.equal(hits.success,true)
      assert.ok(hits.messages.some(m=>m.sessionId==='friend'),'global seed must include the originating session')
      assert.ok(Array.isArray(hits.emptySessionIds) && !hits.emptySessionIds.includes('friend'))
      await js("window.electronAPI.config.set('theme','dark')")
      await js("location.hash='/chat'")
      const input='.session-sidebar .main-header input'
      await present('.session-item[data-session-id="friend"]')
      const search = word=>js("(() => {const el=" + q(input) +
        "; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el," +
        JSON.stringify(word) + "); el.dispatchEvent(new Event('input',{bubbles:true}))})()")
      await search('第二条')
      await present('.global-msg-search-results .session-item')
      await present('.global-msg-search-results .search-phase-hint.done')
      await present('.global-msg-search-results .session-preview .highlight')
      await capture('search-dark.png')
      // Open the contact normally, then search within that same conversation.
      // The click must open the in-session results without a redundant reload.
      await search('')
      await present('.session-list-panel [data-session-id="friend"]')
      await click('.session-list-panel [data-session-id="friend"]')
      await present('.message-bubble')
      await search('第二条')
      await present('.global-msg-search-results .session-item')
      await click('.global-msg-search-results .session-item')
      await present('.in-session-results .result-item')
      assert.equal(await js(q('.in-session-search-popup input')+'.value'),'第二条')
      await capture('current-hit.png')
      await click('.in-session-search-popup .close-btn')
      report.checks.push('当前会话的全局搜索结果可再次打开，消息内容正常高亮')
      await search('服务号')
      await present('[data-session-id="official_accounts_virtual"]')
      assert.equal(await js("document.querySelectorAll('.global-msg-search-results .session-item').length"),0)
      await click('[data-session-id="official_accounts_virtual"]')
      await present('.session-header-viewport.folded')
      assert.equal(await js(q(input)+'.value'),'')
      assert.equal(await js("document.querySelectorAll('.global-msg-search-results').length"),0)
      await click('.folded-header .back-btn')
      await present('.main-header:not([inert]) input')
      await search('演示')
      await present('[data-session-id="friend"] .highlight')
      report.checks.push('全局搜索首批命中带会话身份、切换关键词、进入订阅号和返回联系人搜索')
      assert.equal(requests.length,0)
      report.passed = true
      return
    }
    if (process.argv.includes('--rebuild-editor-test')) {
      const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
      const present = selector => until(() => js('!!' + q(selector)), selector)
      const click = selector => js(q(selector) + '.click()')
      const fill = (selector, value) => js("(() => {const el=" + q(selector) +
        "; Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el," +
        JSON.stringify(value) + "); el.dispatchEvent(new Event('input',{bubbles:true}))})()")
      await js("void(window.alert = m => {window.__editorError = m})")
      await js("window.electronAPI.config.set('theme','dark')")
      await until(() => js("document.documentElement.dataset.theme==='dark'"), 'dark theme')
      await js("location.hash='/chat'")
      const peer = "[...document.querySelectorAll('.session-item')].find(x=>x.innerText.includes('演示备注'))"
      await until(() => js('Boolean(' + peer + ')'), 'demo session')
      await js(peer + '.click()')
      const bubble = '.message-bubble'
      await present(bubble)
      await pause(660)
      const openEditor = async () => {
        await js(q(bubble) + ".dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:500,clientY:350,button:2}))")
        const menu = "[...document.querySelectorAll('.context-menu .menu-item')].find(x=>x.textContent.includes('编辑文字'))"
        await until(() => js('Boolean(' + menu + ')'), 'message menu')
        await js(menu + '.click()')
        await present('#message-edited-at')
        await present('textarea.edit-message-textarea')
      }
      const cancel = async () => {
        await click('.edit-message-modal .btn-secondary')
        await until(() => js("!document.querySelector('.edit-message-modal')"), 'closed editor')
      }
      const checkPanel = async name => {
        await click('.edit-message-modal .ld-trigger')
        await present('.local-date-panel')
        await capture(name)
        assert.ok(await js("(() => {let r=document.querySelector('.local-date-panel').getBoundingClientRect();return r.top>=0 && r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight})()"))
        await click('.local-date-panel .ld-apply')
        await until(() => js("!document.querySelector('.local-date-panel')"), 'close calendar')
      }
      await openEditor()
      const values = "['#message-edited-at','textarea.edit-message-textarea'].map(s=>document.querySelector(s).value)"
      const before = await js(values)
      assert.ok(before.every(Boolean))
      await capture('editor-dark.png')
      assert.notEqual(await js("getComputedStyle(document.querySelector('#message-edited-at')).backgroundColor"), 'rgb(255, 255, 255)')
      await checkPanel('calendar-dark.png')
      await fill('#message-edited-at','2026-12-31T12:51:23')
      await present('.message-time-reset')
      await fill('textarea.edit-message-textarea','仅在隔离测试中修改')
      await cancel()
      await openEditor()
      assert.deepEqual(await js(values), before)
      report.checks.push('消息时间与正文取消后保持原值')
      await fill('#message-edited-at','2026-12-31T12:51:23')
      await fill('textarea.edit-message-textarea','明天见，记得带上相机。')
      await capture('editor-filled.png')
      await click('.edit-message-modal .btn-primary')
      await until(() => js("!document.querySelector('.edit-message-modal') || !!window.__editorError"), 'save')
      assert.equal(await js('window.__editorError || null'), null)
      await until(() => js("[...document.querySelectorAll('.message-bubble')].some(x=>x.textContent.includes('明天见，记得带上相机。'))"), 'changed message visible')
      report.checks.push('保存合成消息和新时间')
      await click('.insert-text-message-btn')
      await present('#message-inserted-at')
      await capture('insert-dark.png')
      await checkPanel('insert-calendar.png')
      await cancel()
      report.checks.push('新增消息使用相同日历并可取消')
      assert.equal(requests.length,0)
      report.passed = true
      return
    }
    if (process.argv.includes('--rebuild-report-export-test')) {
      const {ipcMain: ipc, nativeImage} = require('electron')
      const dir = path.join(profile, 'report-output')
      fs.mkdirSync(dir)
      ipc.removeHandler('dialog:openDirectory')
      let picks = 0
      ipc.handle('dialog:openDirectory', () => {picks++;return {canceled:false,filePaths:[dir]}})
      await js("void (window.alert=m=>{window.__reportError=m})")
      for (const [route,kind,count] of [['/annual-report/view?year=0','年度',11],['/dual-report/view?username=friend&year=0','双人',9]]) {
        report.stage=kind
        await js("location.hash="+JSON.stringify(route))
        await until(()=>js("!!document.querySelector('.annual-report-window[data-scene] button.num-display, .dual-report-window[data-scene] .extract-btn')"),'report scene')
        const trigger="document.querySelector('.annual-report-window button.btn.num-display, .dual-report-window .extract-btn')"
        assert.equal(await js("document.querySelectorAll('button.dot-nav').length"),count)
        if (kind==='双人') {
          await until(()=>js("document.querySelector('.dual-report-window .p0-particle-canvas')?.clientWidth===innerWidth"),'full cover')
        }
        await js(trigger+".click();"+trigger+".click()")
        await until(()=>js("document.querySelector('.exporting-scenes')?.dataset.scene==='1'"),'export active')
        assert.equal(await js("getComputedStyle(" + trigger + ").visibility"),'hidden')
        await js("document.querySelectorAll('.dot-nav')[3]?.click();window.dispatchEvent(new WheelEvent('wheel',{deltaY:99}))")
        await pause(200)
        assert.equal(await js("document.querySelector('.exporting-scenes')?.dataset.scene"),'1')
        await until(()=>js("!document.querySelector('.exporting-scenes')"),'export finished')
        assert.equal(await js("window.__reportError||null"),null)
        const folder=path.join(dir,'历史以来'+kind+'报告_分页面')
        const files=fs.readdirSync(folder).sort()
        assert.equal(files.length,count)
        const different=new Set()
        files.forEach((file,i)=>{
          assert.equal(file.slice(0,3),'P'+String(i).padStart(2,'0'))
          const buf=fs.readFileSync(path.join(folder,file))
          const frame=nativeImage.createFromBuffer(buf)
          assert.ok(!frame.isEmpty() && frame.getSize().width>600)
          different.add(createHash('sha256').update(buf).digest('hex'))
        })
        assert.equal(different.size,count)
        assert.equal(await js("document.querySelector('.annual-report-window').dataset.scene"),'0')
        report.checks.push(kind+'报告逐页导出、锁定切换、校验并恢复现场 '+count+' 页')
        await js("location.hash='/home'")
        await until(()=>js("!!document.querySelector('.studio-connection.online')"),'back to home')
      }
      assert.equal(picks,2)
      assert.equal(requests.length,0)
      report.passed=true
      return
    }
    const previous = restart ? JSON.parse(fs.readFileSync(path.join(profile, 'conversation-tools-result.json'), 'utf8')) : null
    await new Promise((resolve, reject) => server.once('error', reject).listen(previous?.loopbackPort ?? 0, '127.0.0.1', resolve))
    report.loopbackPort = server.address().port
    const endpoint = JSON.stringify('http://127.0.0.1:' + server.address().port + '/v1')
    if (restart) {
      report.stage = 'restart cache and simulated transcript'
      await js("location.hash='/ai-clone?session=friend'")
      await until(() => js("document.querySelector('.clone-style summary')?.textContent.includes('已保存整理结果')"), 'previously saved history')
      const restored = await js("document.querySelector('.clone-transcript').textContent")
      assert.match(restored, /今天过得怎么样/)
      assert.match(restored, /我们接着聊/)
      assert.equal(await js("document.querySelector('.clone-consent input').checked"), false)
      assert.equal(requests.length, 0)
      const directory = path.join(profile, 'clone-state')
      const files = fs.readdirSync(directory)
      assert.equal(files.length, 1)
      assert.doesNotMatch(fs.readFileSync(path.join(directory, files[0])).toString('utf8'), /今天过得怎么样|芒果|对方常用/)
      await js("document.querySelector('.clone-consent input').click()")
      await js(`(() => {
        const input = document.querySelector('.clone-composer textarea')
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'重启后继续')
        input.dispatchEvent(new Event('input',{bubbles:true}))
      })()`)
      failNextReply = 'timeout'
      await js("document.querySelector('.clone-composer button').click()")
      await until(() => js("document.querySelector('.clone-transcript').textContent.includes('重启后继续') && !document.querySelector('.clone-turn[role=status]')"), 'reply using the existing saved profile')
      assert.equal(requests.length, 2, 'restart uses one reply retry and zero analysis batches')
      assert.ok(requests.every(prompt => prompt.trigger === 'reply' && prompt.styleNotes && !prompt.messages))
      await js("document.querySelector('.clone-clear').click()")
      await until(() => js("document.querySelectorAll('.clone-turn').length === 0"), 'clear only the transcript')
      const remaining = await js("window.electronAPI.aiClone.profile('friend')")
      assert.equal(remaining.profile.prepared, true)
      assert.equal(remaining.turns.length, 0)
      report.checks.push('second process restores encrypted results, retries a timeout and continues without sharing history again')
      report.remoteUploads = [...remote].filter(request => !/^(?:GET|HEAD|OPTIONS) /.test(request))
      assert.deepEqual(report.remoteUploads, [])
      delete report.stage
      report.passed = true
      return
    }
    await js(`(async () => {
      const config = window.electronAPI.config
      await config.set('aiModelApiBaseUrl', ${endpoint})
      await config.set('aiModelApiKey', 'loopback-only-fixture')
      await config.set('aiModelApiModel', 'deepseek-v4-pro')
      await config.set('aiModelApiMaxTokens', 500000)
      await config.set('aiModelProfilesJson', JSON.stringify([{id:'fixture',provider:'deepseek',protocol:'openai-compatible'}]))
      await config.set('activeAiModelProfileId','fixture')
    })()`)
    const table = '"Msg_' + createHash('md5').update('friend').digest('hex') + '"'
    const base = Math.floor(Date.now() / 1000) - 3 * 86400
    const early = base - 400 * 86400
    const write = require('./rebuild-synthetic-writer.cjs')
    const makeAvatar = color => js(`(() => {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 64
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = ${JSON.stringify(color)}
      ctx.fillRect(0, 0, 64, 64)
      ctx.fillStyle = 'white'
      ctx.beginPath()
      ctx.arc(32, 30, 13, 0, 2 * Math.PI)
      ctx.fill()
      return canvas.toDataURL('image/png')
    })()`)
    const originalAvatar = await makeAvatar('#5f76a8')
    const alternateAvatar = await makeAvatar('#956987')
    try { write(profile, 'contact/contact.db', 'ALTER TABLE contact ADD COLUMN big_head_url TEXT;') } catch {}
    write(profile, 'contact/contact.db', "UPDATE contact SET big_head_url='" + originalAvatar + "' WHERE username IN ('accountId_self','self');")
    write(profile, 'message/message_0.db', `
      UPDATE ${table} SET create_time=create_time+${base};
      WITH RECURSIVE seed(i) AS (SELECT 0 UNION ALL SELECT i+1 FROM seed WHERE i < 879)
      INSERT INTO ${table}(local_id,create_time,real_sender_id,message_content)
      SELECT i+500,${early}+i,2,CASE WHEN i=0 THEN '很早以前的表达？' ELSE '较早表达示例 ' || i END FROM seed;
    `)
    write(profile, 'message/message_1.db', `
      PRAGMA journal_mode=WAL;
      UPDATE ${table} SET create_time=create_time+${base};
      INSERT INTO ${table}(local_id,create_time,real_sender_id,message_content) VALUES
        (195,${base + 86400},2,'刚泡好一壶茶。'),
        (196,${base + 86445},1,'今天是什么茶？'),
        (197,${base + 86520},2,'还是上次的白茶，很轻。'),
        (198,${base + 173000},1,'这周想找个地方坐坐。'),
        (199,${(base + 173900) * 1000},2,'今天方便聊聊吗？ 测试编号 13800138000');
      INSERT INTO ${table}(local_id,create_time,local_type,real_sender_id,message_content)
        VALUES (200,${base + 174000},3,1,'<msg><img secret="synthetic-private-media-token"/></msg>');
    `)
    const analysis = await js("window.electronAPI.relationshipAnalysis.load('friend')")
    assert.equal(analysis.success, true, analysis.error)
    assert.ok(analysis.analysis.messages.peer > 880 && analysis.analysis.messages.self >= 1)
    assert.equal(analysis.analysis.firstTime, early)
    const week = await js("window.electronAPI.relationshipAnalysis.load('friend','week')")
    assert.equal(week.success, true, week.error)
    assert.equal(analysis.analysis.messages.peer - week.analysis.messages.peer, 880)
    assert.ok(week.analysis.latest.some(item => item.text.includes('今天方便聊聊吗')))
    assert.equal((await js("window.electronAPI.relationshipAnalysis.load('friend','invalid')")).success, false)
    assert.equal((await js("window.electronAPI.relationshipAnalysis.load('group@chatroom')")).success, false)
    assert.equal((await js("window.electronAPI.relationshipAnalysis.advise('friend','',false)")).success, false)
    assert.equal((await js("window.electronAPI.aiClone.reply('friend',[{role:'self',text:'你好'}],false)")).success, false)
    assert.equal(requests.length, 0)
    await js("location.hash='/relationship-analysis'")
    await until(() => js("document.querySelector('.relationship-contact-list button')?.innerText.includes('演示备注')"), 'private session picker')
    await js("document.querySelector('.relationship-contact-list button').click()")
    await until(() => js("Boolean(document.querySelector('.relationship-overview'))"), 'local interaction summary')
    await js("[...document.querySelectorAll('.relationship-ranges button')].find(button=>button.textContent==='最近一周').click()")
    await until(() => js("!document.querySelector('.relationship-reading[aria-busy=true]') && document.querySelector('.relationship-ranges button[aria-pressed=true]')?.textContent==='最近一周'"), 'recent week range')
    assert.equal(await js("Number(document.querySelectorAll('.relationship-metrics strong')[1]?.textContent || 0)"), week.analysis.messages.peer + week.analysis.messages.self)
    assert.equal(await js("document.querySelectorAll('.relationship-reply').length"), 0)
    await js("document.querySelector('.relationship-target-picker').open=true;[...document.querySelectorAll('.relationship-target-picker button')].find(button=>button.textContent.includes('刚泡好一壶茶')).click()")
    assert.match(await js("document.querySelector('.relationship-target > p').textContent"), /刚泡好一壶茶/)
    await js("window.electronAPI.config.set('interfaceStyle','liquid-glass')")
    await until(() => js("document.documentElement.dataset.interfaceStyle==='liquid-glass'"), 'light glass style')
    await capture('relationship-light.png')
    await js("document.querySelector('.relationship-generate').click()")
    await until(async () => {
      const state = await js("({ready: document.querySelector('.relationship-ai-result')?.textContent.includes('简单问候'), error: document.querySelector('.relationship-reading .relationship-error')?.textContent})")
      if (state.error) throw new Error('Synthetic model advice failed after ' + requests.length + ' loopback request(s): ' + state.error)
      return state.ready
    }, 'model advice')
    assert.equal(partialAdvice, true, 'truncated advice is recovered before it reaches the UI')
    assert.equal(requests.length, 1)
    assert.equal(requests[0].target.text, '刚泡好一壶茶。')
    assert.ok(requests[0].excerpts.length <= 16)
    assert.ok(requests[0].excerpts.some(turn => turn.text.includes('[电话]')))
    assert.doesNotMatch(JSON.stringify(requests[0]), /13800138000|演示备注/)
    await js("document.querySelector('.relationship-ai-result').scrollIntoView({block:'center',behavior:'instant'})")
    await capture('relationship-advice.png')
    report.checks.push('all-history and weekly date ranges include the expected data, with redacted advice and private-chat isolation')

    report.stage = 'avatar selection and simulated conversation'
    const profileResult = await js("window.electronAPI.aiClone.profile('friend')")
    assert.ok(profileResult.profile.sampleCount > 880)
    assert.ok(profileResult.profile.messageCount > profileResult.profile.sampleCount)
    assert.equal(profileResult.profile.firstTime, early)
    await js("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});location.hash='/ai-clone?session=friend'")
    await until(() => js("Boolean(document.querySelector('.clone-consent input'))"), 'style simulator')
    assert.match(await js("document.querySelector('.clone-style summary').textContent"), /全部消息/)
    assert.match(await js("document.querySelector('.clone-consent').textContent"), /此私聊的全部消息/)
    assert.equal(requests.length, 1, 'loading the clone must be local until the consent checkbox is checked')
    assert.equal(await js("document.querySelector('.clone-composer textarea').disabled"), true)
    await js(`(async () => {
      const file = new File([await (await fetch(${JSON.stringify(alternateAvatar)})).blob()], 'synthetic-avatar.png', {type:'image/png'})
      const transfer = new DataTransfer()
      transfer.items.add(file)
      const input = document.querySelector('.clone-actions input[type=file]')
      input.files = transfer.files
      input.dispatchEvent(new Event('change',{bubbles:true}))
    })()`)
    await until(() => js("document.querySelector('.clone-header img')?.src.startsWith('data:image/png') && document.querySelector('.clone-actions').innerText.includes('恢复头像')"), 'custom clone avatar')
    const customAvatar = await js("document.querySelector('.clone-header img').src")
    await js("document.querySelector('.clone-consent input').click()")
    await until(() => js("document.querySelector('.clone-activity-body')?.textContent.includes('第 24 条')"), 'first history request shows activity immediately')
    await until(() => js("document.querySelector('.clone-turn.simulation p')?.textContent.includes('白茶')"), 'proactive opening')
    const historicalBatches = completedBatches
    const fullHistory = historicalBatches.flatMap(prompt => prompt.messages)
    assert.ok(historicalBatches.length >= 3)
    assert.equal(historicalBatches[0].messages.length, 12)
    assert.deepEqual(fullHistory.map(row => row.number), Array.from({length: profileResult.profile.messageCount}, (_, index) => index + 1))
    assert.equal(fullHistory[0].text, '很早以前的表达？')
    assert.ok(fullHistory.some(row => row.speaker === 'peer' && row.text.includes('较早表达示例 431')))
    assert.ok(fullHistory.some(row => row.speaker === 'self' && row.type === 3 && row.text === '[图片]'))
    assert.ok(fullHistory.some(row => row.text.includes('[电话]')))
    assert.doesNotMatch(JSON.stringify(fullHistory), /13800138000|演示备注|synthetic-private-media-token|data:image/)
    const opening = requests.at(-1)
    assert.equal(opening.trigger, 'proactive')
    assert.equal(opening.style.sampleCount, profileResult.profile.sampleCount)
    assert.match(opening.styleNotes, /简短/)
    assert.equal(opening.simulatedConversation.length, 0)
    const send = text => js(`(() => {
      const input = document.querySelector('.clone-composer textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)})
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })()`).then(() => js("document.querySelector('.clone-composer button').click()"))
    failNextReply = 'rate'
    await send('今天过得怎么样？')
    await until(() => js("document.querySelector('.clone-read-error p')?.textContent.includes('过于频繁')"), 'specific model failure')
    assert.equal(await js("document.querySelector('.clone-composer textarea').value"), '今天过得怎么样？')
    assert.doesNotMatch(await js("document.querySelector('.clone-read-error').textContent"), /fixture private value/)
    failNextReply = 'redirect'
    await js("document.querySelector('.clone-read-error button').click()")
    await until(() => js("document.querySelector('.clone-read-error p')?.textContent.includes('模型调用失败')"), 'model redirect fails locally')
    assert.equal(redirectedPosts, 0, 'private conversation requests must not follow redirects')
    await js("document.querySelector('.clone-read-error button').click()")
    await until(() => js("document.querySelectorAll('.clone-turn.simulation').length===2 && !document.querySelector('.clone-turn[role=status]')"), 'first simulated reply')
    assert.equal(await js("document.querySelector('.clone-turn.self img').src"), originalAvatar)
    assert.equal(await js("document.querySelector('.clone-turn.simulation img').src"), customAvatar)
    await send('我们接着聊。')
    await until(() => js("document.querySelectorAll('.clone-turn.simulation p').length===3 && !document.querySelector('.clone-turn[role=status]')"), 'second simulated reply')
    assert.equal(requests.filter(prompt => prompt.messages).length, historicalBatches.length + 1, 'reply retries must reuse processed history')
    assert.equal(requests.at(-1).simulatedConversation.length, 4)
    assert.doesNotMatch(JSON.stringify(requests.at(-1)), /13800138000|演示备注|data:image/)
    await until(() => js("document.querySelector('.clone-transcript').textContent.includes('晚点也可以')"), 'proactive follow-up')
    assert.equal(requests.at(-1).trigger, 'proactive')
    await js("Promise.all([window.electronAPI.config.set('interfaceStyle','nocturne'),window.electronAPI.config.set('theme','dark')])")
    await until(() => js("document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.interfaceStyle==='nocturne'"), 'dark theme')
    await capture('ai-clone-dark.png')
    win.setSize(820, 780)
    await capture('ai-clone-compact.png')
    assert.equal(await js("document.querySelector('.relationship-analysis').scrollWidth <= document.querySelector('.relationship-analysis').clientWidth + 2"), true)
    assert.equal(await js("document.querySelector('.clone-composer button').getBoundingClientRect().bottom <= innerHeight"), true, 'compact composer stays inside the window')
    report.stage = 'restore saved conversation'
    await js("location.hash='/relationship-analysis?session=friend'")
    await until(() => js("Boolean(document.querySelector('.relationship-overview'))"), 'leave simulator')
    await js("location.hash='/ai-clone?session=friend'")
    await until(() => js("Boolean(document.querySelector('.clone-consent input'))"), 'reopen simulator')
    assert.equal(await js("document.querySelector('.clone-consent input').checked"), false)
    assert.ok(await js("document.querySelectorAll('.clone-turn').length >= 5"))
    assert.equal((await js(`window.electronAPI.aiClone.reply('friend',[{role:'self',text:'测试'}],${JSON.stringify(profileResult.profile.approval)})`)).success, false)
    await until(() => js(`document.querySelector('.clone-header img')?.src === ${JSON.stringify(customAvatar)}`), 'avatar persisted locally')
    await js("[...document.querySelectorAll('.clone-actions button')].find(button=>button.textContent.includes('恢复头像')).click()")
    await until(() => js("!document.querySelector('.clone-actions').innerText.includes('恢复头像')"), 'restore default avatar')
    report.checks.push('all qualifying records including both directions and media reach the consented model; progress survives slow and timed-out batches, replies reuse history, and simulated chat restores')

    report.stage = 'showcase modules'
    win.setSize(1360, 900)
    await js("window.electronAPI.config.set('interfaceStyle','orbital')")
    await until(() => js("document.documentElement.dataset.interfaceStyle==='orbital'"), 'spatial style')
    await js("location.hash='/tasks'")
    await until(() => js("Boolean(document.querySelector('.spatial-tasks .spatial-card'))"), 'task selection')
    await pause(600)
    await capture('task-selection-dark.png')
    win.setSize(820, 680)
    await pause(700)
    await capture('task-selection-compact.png')
    assert.equal(await js(`document.querySelector('.content').scrollWidth <= document.querySelector('.content').clientWidth + 1`), true)
    win.setSize(1360, 900)
    await js(`document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true}))`)
    assert.equal(await js(`document.activeElement.matches('.spatial-search input')`), true)
    await js(`(() => {const el = document.activeElement; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, '年度'); el.dispatchEvent(new Event('input', {bubbles:true}))})()`)
    await until(() => js(`document.querySelector('.spatial-detail h2')?.innerText.includes('年度')`), 'task search filters the active card')
    await js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`)
    await until(() => js(`document.querySelector('.spatial-search input').value === '' && document.querySelectorAll('.spatial-card').length > 1`), 'Escape restores task deck')

    await js("window.electronAPI.config.set('interfaceStyle','nocturne')")
    write(profile, 'message/message_1.db', `UPDATE ${table} SET create_time=${base + 173900},message_content='今天方便聊聊吗？' WHERE local_id=199;`)
    write(profile, 'message/message_1.db', `INSERT INTO ${table}(local_id,create_time,local_type,real_sender_id,message_content)
      VALUES (201,${base + 175000},49,1,'<msg><appmsg><title>2026 年合成测试附件与很长很长的示例文件名用于验证小窗口阅读.pdf</title><type>6</type><appattach><totallen>233668</totallen><fileext>pdf</fileext></appattach></appmsg></msg>');`)
    write(profile, 'contact/contact.db', "UPDATE contact SET flag=flag|2048 WHERE username='friend';")
    write(profile, 'session/session.db', `UPDATE SessionTable SET sort_timestamp=${base + 176000},last_timestamp=${base + 176000} WHERE username='group@chatroom';`)
    await js("location.hash='/chat'")
    await win.webContents.capturePage()
    const friend = "[...document.querySelectorAll('.session-item')].find(item => item.innerText.includes('演示备注'))"
    await until(() => js("Boolean(" + friend + ")"), 'synthetic chat list')
    await until(() => js("document.querySelector('.session-item')?.dataset.sessionId === 'friend' && Boolean(document.querySelector('.session-item .session-pin'))"), 'pinned session precedes newer chats')
    await js(friend + ".click()")
    await until(() => js("Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)'))"), 'synthetic chat timeline')
    // The chat uses Virtuoso's customScrollParent. Wait for measurement before scrolling.
    await until(() => js(`(() => {
      const scroller = document.querySelector('.message-area .message-list.loaded')
      if (!scroller || !scroller.clientHeight || !scroller.querySelector('.message-bubble')) return false
      if (scroller.querySelector('.message-bubble.sent .file-message')) return true
      if (scroller.scrollHeight > scroller.clientHeight) scroller.scrollTop = scroller.scrollHeight
      return false
    })()`), 'sent file card in the synthetic timeline')
    assert.doesNotMatch(await js("document.querySelector('.message-list').innerText"), /13800138000/)
    await capture('chat-dark.png')
    win.setSize(820, 760)
    await until(() => js(`(() => {
      const file = document.querySelector('.message-bubble.sent .file-message')
      if (!file) return false
      const title = file.querySelector('.file-name')
      const bounds = file.getBoundingClientRect()
      const style = getComputedStyle(file)
      return bounds.width > 160 && bounds.right <= innerWidth && style.backgroundColor !== 'rgb(255, 255, 255)' &&
        getComputedStyle(title).textOverflow === 'ellipsis' && title.title.endsWith('.pdf')
    })()`), 'file card follows the dark theme and long filenames truncate cleanly')
    await js("document.querySelector('.message-bubble.sent .file-message').scrollIntoView({block:'center',behavior:'instant'})")
    await until(() => js(`(() => {
      const card = document.querySelector('.message-bubble.sent .file-message')?.getBoundingClientRect()
      const timeline = document.querySelector('.message-content-wrapper')?.getBoundingClientRect()
      return card && timeline && card.top >= timeline.top && card.bottom <= timeline.bottom
    })()`), 'file card fully visible in the timeline')
    assert.equal(await js(`(() => {
      const heading = document.querySelector('.message-header h3')
      return heading.title.length > 0 && heading.offsetHeight <= Number.parseFloat(getComputedStyle(heading).lineHeight) + 2
    })()`), true, 'chat heading must stay on one line beside the tools')
    await capture('chat-file-compact.png')
    write(profile, 'contact/contact.db', "UPDATE contact SET flag=flag&~2048 WHERE username='friend';")
    await until(() => js("document.querySelector('.session-item')?.dataset.sessionId !== 'friend' && !document.querySelector('.session-item[data-session-id=friend] .session-pin')"), 'live pin refresh')
    report.checks.push('pinned and regular sessions sort by activity and refresh live; file cards use the current theme and fit narrow windows')
    report.stage = 'per-session draft continuity'
    const { ipcMain } = require('electron')
    let attempted = 0
    for (const name of ['connect','send','status','disconnect']) {
      const channel = 'wechatSender:' + name
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => {
        if (name === 'send') attempted++
        return {success:false,reason:'conversation-mismatch'}
      })
    }
    const value = "document.querySelector('.wechat-composer textarea')?.value"
    const title = "document.querySelector('.composer-target')?.title"
    await until(() => js(value + " === ''"), 'empty synthetic composer')
    const initialTitle = await js(title)
    assert.ok(initialTitle)
    const typeDraft = text => js("(() => {const t=document.querySelector('.wechat-composer textarea'); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,"+JSON.stringify(text)+"); t.dispatchEvent(new Event('input',{bubbles:true}))})()")
    await typeDraft('合成草稿 A')
    await js("document.querySelector('.session-item:not([data-session-id=friend])').click()")
    await until(() => js(title + " && " + title + " !== " + JSON.stringify(initialTitle) + " && " + value + " === ''"), 'isolated second draft')
    await typeDraft('合成草稿 B')
    await js(friend + ".click()")
    await until(() => js(title + " === " + JSON.stringify(initialTitle) + " && " + value + " === '合成草稿 A'"), 'restored first draft')
    assert.equal(attempted,0)
    report.checks.push('switching chats isolates and restores unsent text without sending')
    report.stage = 'default design and keyboard-accessible shortcuts'
    win.setSize(1320, 900)
    await js("Promise.all([window.electronAPI.config.set('interfaceStyle','default'),window.electronAPI.config.set('theme','light')])")
    await js("location.hash='/home'")
    await until(() => js("document.querySelector('.studio-default .studio-shortcuts')?.children.length===4 && document.documentElement.dataset.mode==='light'"), 'default home')
    await capture('home-default-light.png')
    await js("[...document.querySelectorAll('.studio-default .studio-shortcuts a')].find(link => link.hash === '#/ai').click()")
    await until(() => js("Boolean(document.querySelector('.agent-page[data-ai-style=default] .agent-studio-suggestions'))"), 'default assistant')
    await capture('assistant-default-light.png')
    assert.equal(await js("document.querySelector('.agent-page').scrollWidth <= document.querySelector('.agent-page').clientWidth"), true)
    report.checks.push('default home and assistant typography, spacing and direct module navigation')
    report.remoteRequests = [...remote]
    report.remoteUploads = report.remoteRequests.filter(request => !/^(?:GET|HEAD|OPTIONS) /.test(request))
    assert.deepEqual(report.remoteUploads, [], 'unexpected remote uploads from the packaged app scenario')
    assert.equal(await js("typeof window.electronAPI.cloud"), 'undefined')
    report.checks.push('legacy telemetry is absent; remote upload monitoring during startup, analysis, clone and chat found zero uploads')
    delete report.stage
    report.passed = true
  } catch (error) {
    report.error = error.stack || String(error)
  } finally {
    if (win && !win.isDestroyed()) win.webContents.endFrameSubscription()
    server.close()
    fs.writeFileSync(path.join(profile, restart ? 'conversation-restart-result.json' : 'conversation-tools-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
