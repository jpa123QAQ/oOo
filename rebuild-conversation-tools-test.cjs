// Packaged renderer and model adapter checks, with an isolated synthetic account.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const { createHash } = require('node:crypto')
  const fs = require('node:fs')
  const http = require('node:http')
  const path = require('node:path')
  const report = { passed: false, syntheticAccountOnly: true, realMessagesSent: 0, checks: [] }
  const requests = []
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
    const win = await until(() => BrowserWindow.getAllWindows().find(item =>
      !item.isDestroyed() && item.webContents.getURL().includes('/dist/index.html')), 'production window')
    win.setSize(1360, 1040)
    win.webContents.setBackgroundThrottling(false)
    const js = code => win.webContents.executeJavaScript(code)
    const capture = async name => {
      await js("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))")
      await win.webContents.capturePage()
      await pause(250)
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
    const base = Math.floor(Date.UTC(2026, 10, 14, 10) / 1000)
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
    write(profile, 'message/message_0.db', `UPDATE ${table} SET create_time=create_time+${base};`)
    write(profile, 'message/message_1.db', `
      PRAGMA journal_mode=WAL;
      UPDATE ${table} SET create_time=create_time+${base};
      INSERT INTO ${table}(local_id,create_time,real_sender_id,message_content) VALUES
        (195,${base + 86400},2,'刚泡好一壶茶。'),
        (196,${base + 86445},1,'今天是什么茶？'),
        (197,${base + 86520},2,'还是上次的白茶，很轻。'),
        (198,${base + 173000},1,'这周想找个地方坐坐。'),
        (199,${base + 173900},2,'今天方便聊聊吗？ 测试编号 13800138000');
    `)
    const analysis = await js("window.electronAPI.relationshipAnalysis.load('friend')")
    assert.equal(analysis.success, true, analysis.error)
    assert.ok(analysis.analysis.messages.peer >= 1 && analysis.analysis.messages.self >= 1)
    assert.equal((await js("window.electronAPI.relationshipAnalysis.load('group@chatroom')")).success, false)
    assert.equal((await js("window.electronAPI.relationshipAnalysis.advise('friend','',false)")).success, false)
    assert.equal((await js("window.electronAPI.aiClone.reply('friend',[{role:'self',text:'你好'}],false)")).success, false)
    assert.equal(requests.length, 0)
    await js("location.hash='/relationship-analysis'")
    await until(() => js("document.querySelector('.relationship-contact-list button')?.innerText.includes('演示备注')"), 'private session picker')
    await js("document.querySelector('.relationship-contact-list button').click()")
    await until(() => js("Boolean(document.querySelector('.relationship-overview'))"), 'local interaction summary')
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
    report.checks.push('local analysis, chat selection, group exclusion, consent and redacted model advice')

    report.stage = 'avatar selection and simulated conversation'
    await js("Object.defineProperty(document,'visibilityState',{configurable:true,get:()=> 'visible'});location.hash='/ai-clone?session=friend'")
    await until(() => js("Boolean(document.querySelector('.clone-consent input'))"), 'style simulator')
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
    write(profile, 'message/message_1.db', `UPDATE ${table} SET message_content='今天方便聊聊吗？' WHERE local_id=199;`)
    await js("location.hash='/chat'")
    const friend = "[...document.querySelectorAll('.session-item')].find(item => item.innerText.includes('演示备注'))"
    await until(() => js("Boolean(" + friend + ")"), 'synthetic chat list')
    await js(friend + ".click()")
    await until(() => js("Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)')) && document.querySelector('.message-list')?.innerText.includes('今天方便聊聊吗') && !document.querySelector('.message-list').innerText.includes('测试编号')"), 'synthetic chat timeline')
    await capture('chat-dark.png')
    report.checks.push('task selection and chat timeline in two alternate styles')
    delete report.stage
    report.passed = true
  } catch (error) {
    report.error = error.stack || String(error)
  } finally {
    server.close()
    fs.writeFileSync(path.join(profile, 'conversation-tools-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
