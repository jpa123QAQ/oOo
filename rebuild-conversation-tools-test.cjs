// Packaged renderer and model adapter checks, with an isolated synthetic account.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const { createHash } = require('node:crypto')
  const fs = require('node:fs')
  const http = require('node:http')
  const path = require('node:path')
  const report = { passed: false, syntheticAccountOnly: true, realMessagesSent: 0, checks: [] }
  let win
  const requests = []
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
  const server = http.createServer((request, response) => {
    let raw = ''
    request.setEncoding('utf8')
    request.on('data', part => { raw += part })
    request.on('end', () => {
      try {
        assert.equal(request.url, '/v1/chat/completions')
        const body = JSON.parse(raw)
        const text = body.messages.findLast(message => message.role === 'user').content
        const prompt = JSON.parse(text)
        requests.push(prompt)
        const content = prompt.styleExamples
          ? prompt.trigger === 'proactive'
            ? (prompt.simulatedConversation.length ? '有空再接着说，晚点也可以呀。' : '今天喝到一壶很清的白茶，你今天怎么样？')
            : prompt.simulatedConversation.length > 2 ? '好呀，今天想从哪件事聊起？' : '那就先聊今天的小事吧。'
          : JSON.stringify({
          reading: '两边都在接话，近期有几句关于今天安排的交流。',
          replies: [{ label: '接住话题', text: '你方便时跟我讲讲今天的事吧。' }, { label: '简单问候', text: '今天还顺利吗？' }]
        })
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
    const deadline = Date.now() + 35_000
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
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    const endpoint = JSON.stringify('http://127.0.0.1:' + server.address().port + '/v1')
    await js(`(async () => {
      const config = window.electronAPI.config
      await config.set('aiModelApiBaseUrl', ${endpoint})
      await config.set('aiModelApiKey', 'loopback-only-fixture')
      await config.set('aiModelApiModel', 'test-model')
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
    assert.equal(await js("document.querySelectorAll('.relationship-reply').length"), 2)
    await js("window.electronAPI.config.set('interfaceStyle','liquid-glass')")
    await until(() => js("document.documentElement.dataset.interfaceStyle==='liquid-glass'"), 'light glass style')
    await capture('relationship-light.png')
    await js("document.querySelector('.relationship-model').open=true;document.querySelector('.relationship-consent input').click()")
    await js("document.querySelector('.relationship-generate').click()")
    await until(() => js("document.querySelector('.relationship-ai-result')?.textContent.includes('简单问候')"), 'model advice')
    assert.equal(requests.length, 1)
    assert.ok(requests[0].excerpts.length <= 16)
    assert.ok(requests[0].excerpts.some(turn => turn.text.includes('[电话]')))
    assert.doesNotMatch(JSON.stringify(requests[0]), /13800138000|演示备注/)
    await js("document.querySelector('.relationship-ai-result').scrollIntoView({block:'center',behavior:'instant'})")
    await capture('relationship-advice.png')
    report.checks.push('all-history and weekly date ranges include the expected data, with redacted advice and private-chat isolation')

    report.stage = 'avatar selection and simulated conversation'
    await js("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});location.hash='/ai-clone?session=friend'")
    await until(() => js("Boolean(document.querySelector('.clone-consent input'))"), 'style simulator')
    assert.match(await js("document.querySelector('.clone-style summary').textContent"), /全部历史/)
    const profileResult = await js("window.electronAPI.aiClone.profile('friend')")
    assert.ok(profileResult.profile.sampleCount > 880)
    assert.equal(profileResult.profile.firstTime, early)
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
    await until(() => js("document.querySelector('.clone-turn.simulation p')?.textContent.includes('白茶')"), 'proactive opening')
    assert.equal(requests[1].trigger, 'proactive')
    assert.equal(requests[1].style.sampleCount, profileResult.profile.sampleCount)
    assert.ok(requests[1].styleExamples.includes('很早以前的表达？'))
    assert.ok(requests[1].styleExamples.length <= 16)
    assert.equal(requests[1].simulatedConversation.length, 0)
    const send = text => js(`(() => {
      const input = document.querySelector('.clone-composer textarea')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(text)})
      input.dispatchEvent(new Event('input',{bubbles:true}))
    })()`).then(() => js("document.querySelector('.clone-composer button').click()"))
    await send('今天过得怎么样？')
    await until(() => js("document.querySelectorAll('.clone-turn.simulation').length===2 && !document.querySelector('.clone-turn[role=status]')"), 'first simulated reply')
    assert.equal(await js("document.querySelector('.clone-turn.self img').src"), originalAvatar)
    assert.equal(await js("document.querySelector('.clone-turn.simulation img').src"), customAvatar)
    await send('我们接着聊。')
    await until(() => js("document.querySelectorAll('.clone-turn.simulation p').length===3 && !document.querySelector('.clone-turn[role=status]')"), 'second simulated reply')
    assert.equal(requests.length, 4)
    assert.equal(requests[3].simulatedConversation.length, 4)
    assert.ok(requests[3].styleExamples.some(text => text.includes('[电话]')))
    assert.doesNotMatch(JSON.stringify(requests[3]), /13800138000|演示备注|data:image/)
    await until(() => js("document.querySelector('.clone-transcript').textContent.includes('晚点也可以')"), 'proactive follow-up')
    assert.equal(requests[4].trigger, 'proactive')
    await js("Promise.all([window.electronAPI.config.set('interfaceStyle','nocturne'),window.electronAPI.config.set('theme','dark')])")
    await until(() => js("document.documentElement.dataset.theme==='dark' && document.documentElement.dataset.interfaceStyle==='nocturne'"), 'dark theme')
    await capture('ai-clone-dark.png')
    win.setSize(820, 780)
    await capture('ai-clone-compact.png')
    assert.equal(await js("document.querySelector('.relationship-analysis').scrollWidth <= document.querySelector('.relationship-analysis').clientWidth + 2"), true)
    assert.equal(await js("document.querySelector('.clone-composer button').getBoundingClientRect().bottom <= innerHeight"), true, 'compact composer stays inside the window')
    report.stage = 'clear conversation and reopen'
    await js("document.querySelector('.clone-clear').click()")
    await until(() => js("document.querySelectorAll('.clone-turn').length === 0"), 'clear transcript')
    await js("location.hash='/relationship-analysis?session=friend'")
    await until(() => js("Boolean(document.querySelector('.relationship-overview'))"), 'leave simulator')
    await js("location.hash='/ai-clone?session=friend'")
    await until(() => js("Boolean(document.querySelector('.clone-consent input'))"), 'reopen simulator')
    assert.equal(await js("document.querySelector('.clone-consent input').checked || document.querySelectorAll('.clone-turn').length > 0"), false)
    await until(() => js(`document.querySelector('.clone-header img')?.src === ${JSON.stringify(customAvatar)}`), 'avatar persisted locally')
    await js("[...document.querySelectorAll('.clone-actions button')].find(button=>button.textContent.includes('恢复头像')).click()")
    await until(() => js("!document.querySelector('.clone-actions').innerText.includes('恢复头像')"), 'restore default avatar')
    report.checks.push('style sample, proactive opening and follow-up, two contextual replies, original and custom avatars, redaction, compact layout and transcript clearing')

    report.stage = 'showcase modules'
    win.setSize(1360, 900)
    await js("window.electronAPI.config.set('interfaceStyle','orbital')")
    await until(() => js("document.documentElement.dataset.interfaceStyle==='orbital'"), 'spatial style')
    await js("location.hash='/tasks'")
    await until(() => js("Boolean(document.querySelector('.spatial-tasks .spatial-card'))"), 'task selection')
    await pause(600)
    await capture('task-selection-dark.png')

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
    await js(`for (const scroller of document.querySelectorAll('.message-area [data-virtuoso-scroller],.message-area [data-testid="virtuoso-scroller"]')) scroller.scrollTop = scroller.scrollHeight`)
    await until(() => js("Boolean(document.querySelector('.message-bubble.sent .file-message'))"), 'sent file card in the synthetic timeline')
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
    fs.writeFileSync(path.join(profile, 'conversation-tools-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
