// Real Electron windows and production React components; synthetic messages only.
module.exports = async ({app, profile}) => {
  const {BrowserWindow, ipcMain} = require('electron')
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
  const report = {passed: false, syntheticAccountOnly: true, desktopCapture: false, checks: []}
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  let win, popup, reference
  const trace = stage => { report.stage = stage; fs.writeFileSync(path.join(profile, 'popup-progress.json'), JSON.stringify(report)) }
  const until = async (fn, budget = 20000) => {
    const end = Date.now() + budget
    while (Date.now() < end) { const result = await fn(); if (result) return result; await pause(20) }
    throw Error('Popup acceptance timed out: ' + report.stage)
  }
  try {
    assert.equal(process.env.WEFLOW_SYNTHETIC_TEST, '1')
    await app.whenReady()
    report.windowPhases = []
    app.on('browser-window-created', (_event, candidate) => {
      const phase = {windowId: candidate.id, createdAt: Date.now()}
      report.windowPhases.push(phase)
      for (const event of ['dom-ready','did-finish-load']) candidate.webContents.once(event, () => { phase[event] = Date.now() - phase.createdAt })
      candidate.once('ready-to-show', () => { phase['ready-to-show'] = Date.now() - phase.createdAt })
    })
    await until(() => ipcMain.listenerCount('notification:ready') > 0)
    win = new BrowserWindow({show: false, width: 1400, height: 900, webPreferences: {offscreen: true, preload: path.join(app.getAppPath(), 'dist-electron/preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false}})
    await win.loadFile(path.join(app.getAppPath(), 'dist/index.html'))
    const execute = async (target, source) => {
      try { return await target.webContents.executeJavaScript(source) }
      catch (error) { report.failedScript = source.slice(0, 1600); throw error }
    }
    const js = source => execute(win, source)
    const pjs = source => execute(popup, source)
    await until(() => js("Boolean(document.querySelector('.sidebar'))"))
    await js("void Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});void Object.defineProperty(document,'hidden',{configurable:true,get:()=>false})")
    await js("window.electronAPI.config.set('glassEffectEnabled',false)")
    await js("window.electronAPI.config.set('notificationEnabled',true)")
    // Exercise the actual cold-window path as well as subsequent warm sends.
    for (const candidate of BrowserWindow.getAllWindows()) {
      if (candidate.webContents.getURL().includes('#/notification-window')) candidate.destroy()
    }
    const show = async title => {
      const start = Date.now()
      await js(`window.electronAPI.notification.show({sessionId:'synthetic-popup',title:${JSON.stringify(title)},content:'仅用于通知回归检查'})`)
      popup = await until(() => BrowserWindow.getAllWindows().find(w => !w.isDestroyed() && w.webContents.getURL().includes('#/notification-window')))
      await until(() => pjs(`Boolean(document.querySelector('#notification-current .notification-toast-container.visible')) && document.querySelector('#notification-current .notification-title')?.textContent===${JSON.stringify(title)}`))
      assert.equal(popup.isVisible(), true)
      return Date.now() - start
    }
    trace('first popup and warm delivery latency')
    const first = await show('首次通知检查')
    const latencies = []
    for (let i = 0; i < 8; i++) latencies.push(await show('连续通知检查 ' + i))
    const sorted = [...latencies].sort((a, b) => a - b)
    report.latency = {firstPopupMs: first, firstPopupUsesNewWindow: true, warmPopupMs: latencies, warmMedianMs: sorted[Math.floor(sorted.length / 2)], warmMaximumMs: sorted.at(-1), measuredUntil: 'production card is mounted and visible; 20ms polling interval'}
    assert.ok(first < 1500, 'the lightweight cold notification must not load the full application')
    assert.ok(sorted.at(-1) < 1500, 'warm notifications must not stall behind capture or page lifecycle events')
    report.checks.push('实际通知窗口首次及八次连续弹出正常，已记录页面可见延迟')

    trace('notification appearance parity with the original route')
    // Theme and material comparisons can exceed a toast's normal five-second
    // lifetime. Extend only that timer for this comparison, then restore it
    // before the close/reload tests; rendering and animation timers stay native.
    const extendLifetime = "window.__nativeSetTimeout=window.setTimeout;void(window.setTimeout=(callback,delay,...args)=>window.__nativeSetTimeout(callback,delay===5000?60000:delay,...args))"
    await pjs(extendLifetime)
    await show('外观对照通知')
    reference = new BrowserWindow({show: false, width: 344, height: 114, webPreferences: {offscreen: true, preload: path.join(app.getAppPath(), 'dist-electron/preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false}})
    let referenceReady = false
    const onReferenceReady = event => { if (event.sender === reference?.webContents) referenceReady = true }
    ipcMain.on('notification:ready', onReferenceReady)
    await reference.loadFile(path.join(app.getAppPath(), 'dist/index.html'), {hash: '/notification-window'})
    await until(() => referenceReady)
    ipcMain.removeListener('notification:ready', onReferenceReady)
    const rjs = source => execute(reference, source)
    await rjs(extendLifetime)
    // Both pages receive the same non-capturing payload; enable their existing
    // CSS glass layer without requesting a native panel or desktop stream.
    reference.webContents.send('notification:show', {deliveryId: 'synthetic-reference', sessionId: 'synthetic-popup', title: '外观对照通知', content: '仅用于通知回归检查', backdrop: {native: false, sourceId: null, winX: 0, winY: 0, width: 1440, height: 900}})
    await until(() => rjs("Boolean(document.querySelector('#notification-current .notification-title'))"))
    await js("window.__themeWrites=0;void(window.__removeThemeCounter=window.electronAPI.config.onChanged(({key})=>{if(key==='theme')window.__themeWrites++}))")
    await js("window.electronAPI.config.set('glassEffectEnabled',true)")
    const styles = ['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast']
    const appearance = "(()=>{const selectors=['.liquid-glass','.notification-title','.notification-body','.notification-avatar'];const result=selectors.map(selector=>{const el=document.querySelector('#notification-current '+selector),s=getComputedStyle(el);return [s.color,s.backgroundColor,s.borderRadius,s.boxShadow,s.fontFamily,s.fontSize,s.fontWeight,s.lineHeight]});const map=document.querySelector('#notification-current feImage');return {styles:result,map:map?[map.getAttribute('href'),map.getAttribute('width'),map.getAttribute('height')]:null,scales:[...document.querySelectorAll('#notification-current feDisplacementMap')].map(el=>el.getAttribute('scale'))}})()"
    const closeTarget = `(() => {
      const el = document.querySelector('#notification-current .notification-close')
      const rect = el.getBoundingClientRect()
      const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2)
      const hit = (x, y) => document.elementFromPoint(x, y)?.closest('.notification-close') === el
      return {x, y, center: hit(x, y), edge: hit(x + 11, y - 4)}
    })()`
    async function clickClose(offset = 0) {
      const {x, y, center, edge} = await pjs(closeTarget)
      assert.ok(center && edge)
      const api = popup.webContents.debugger
      api.attach('1.3')
      try {
        for (const type of ['mouseMoved','mousePressed','mouseReleased']) {
          await api.sendCommand('Input.dispatchMouseEvent', {
            type, x: x + offset, y, button: 'left', clickCount: 1
          })
        }
      } finally { api.detach() }
    }
    // A fixed 80 ms delay could sample a color transition one frame early
    // on either renderer. Flush layout and wait for finite transitions only.
    const settle = `(async () => {
      const root = document.querySelector('#notification-current')
      root.getBoundingClientRect()
      const active = root.getAnimations({subtree:true}).filter(animation =>
        animation instanceof CSSTransition && animation.playState === 'running')
      await Promise.allSettled(active.map(animation => animation.finished))
      return true
    })()`
    async function settledAppearance() {
      await pause(50)
      await Promise.all([pjs(settle), rjs(settle)])
      return Promise.all([pjs(appearance), rjs(appearance)])
    }
    let comparisons = 0
    for (const style of styles) for (const mode of ['light', 'dark']) {
      trace('notification appearance ' + style + ' ' + mode)
      await js(`Promise.all([window.electronAPI.config.set('interfaceStyle',${JSON.stringify(style)}),window.electronAPI.config.set('theme',${JSON.stringify(mode)})])`)
      const match = `document.documentElement.dataset.interfaceStyle===${JSON.stringify(style)}&&document.documentElement.dataset.mode===${JSON.stringify(mode)}&&document.documentElement.dataset.glass==='on'`
      try { await until(() => pjs(match)); await until(() => rjs(match)) }
      catch (error) {
        report.appearanceMismatch = {style, mode, current: await pjs('({...document.documentElement.dataset})'), original: await rjs('({...document.documentElement.dataset})')}
        throw error
      }
      const [actual, expected] = await settledAppearance()
      assert.deepEqual(actual, expected, style + ' ' + mode + ' notification appearance')
      assert.equal(await pjs("!!document.querySelector('#notification-current .glass-caustic')"),true)
      const hit = await pjs(closeTarget)
      assert.ok(hit.center && hit.edge, 'unreachable close button ' + style + ' ' + mode)
      comparisons++
    }
    report.notificationStyleParity = {comparedWith: 'original main application notification route', styleAndModeCases: comparisons, exactOpticalMapAndStrength: true, matchedTextColorAndTypography: true, matchedSurfaceAndShadow: true}
    report.themeWrites = await js("(()=>{window.__removeThemeCounter();return window.__themeWrites})()")
    assert.equal(report.themeWrites, styles.length * 2, 'remote appearance changes must not be echoed back as extra configuration writes')
    const materials = ['frost', 'crystal', 'pearl', 'aurora', 'ink', 'liquid']
    for (const skin of materials) {
      trace('notification material ' + skin)
      await js("window.electronAPI.config.set('notificationStyle'," + JSON.stringify(skin) + ")")
      const agree = "document.querySelector('#notification-current .notification-toast-container')?.dataset.notificationStyle === " + JSON.stringify(skin)
      await until(() => pjs(agree))
      await until(() => rjs(agree))
      const [current, original] = await settledAppearance()
      assert.deepEqual(current, original, 'notification material mismatch ' + skin)
      assert.equal(!!current.map, !['frost','ink'].includes(skin), 'lens map ' + skin)
      assert.equal(await pjs("!!document.querySelector('#notification-current .glass-optical-surface')"), skin !== 'ink')
      const hit = await pjs(closeTarget)
      assert.ok(hit.center && hit.edge, 'close button blocked ' + skin)
    }
    report.materialParity = materials
    report.checks.push('六种弹窗材质与主窗口渲染一致，关闭区域可用')
    await pjs("void(window.setTimeout=window.__nativeSetTimeout)")
    await rjs("void(window.setTimeout=window.__nativeSetTimeout)")
    report.comparisonLifetime = {visualComparisonOnlyMs: 60000, restoredToNativeTimers: true}
    report.checks.push('独立通知页面与原页面在15种风格的明暗模式下外观、透镜贴图与折射强度一致')
    reference.destroy(); reference = null
    await js("window.electronAPI.config.set('glassEffectEnabled',false)")

    trace('notification anchors and optical layers')
    const area = require('electron').screen.getPrimaryDisplay().workArea
    for (const anchor of ['bottom-left','bottom-right','top-left','top-center','top-right']) {
      await js(`window.electronAPI.config.set('notificationPosition','${anchor}')`)
      await show('定位检查 ' + anchor)
      await pause(480)
      const b = popup.getBounds()
      assert.equal(b.y, anchor.startsWith('bottom') ? area.y + area.height - b.height - 20 : area.y + 20)
      assert.equal(b.x, anchor === 'top-center' ? area.x + Math.floor((area.width - b.width) / 2)
        : anchor.endsWith('left') ? area.x + 20 : area.x + area.width - b.width - 20)
      assert.equal(b.width, anchor === 'top-center' ? 280 : 344)
      assert.equal(await pjs("Boolean(document.querySelector('#notification-current .glass-caustic'))"),false)
    }
    report.checks.push('通知五种停靠位置对齐，关闭玻璃后无光学图层')
    trace('close and immediate replacement')
    await clickClose(11)
    await show('关闭期间的新通知')
    await pause(450)
    assert.equal(popup.isVisible(), true)
    assert.equal(await pjs("document.querySelector('#notification-current .notification-title')?.textContent"), '关闭期间的新通知')
    trace('active renderer reload')
    popup.webContents.reload()
    await until(() => !popup.webContents.isLoadingMainFrame())
    await until(() => pjs("document.querySelector('#notification-current .notification-title')?.textContent==='关闭期间的新通知'"))
    fs.writeFileSync(path.join(profile, 'notification-restored.png'), (await popup.webContents.capturePage()).toPNG())
    await clickClose()
    await until(() => !popup.isVisible())
    popup.webContents.reload()
    await until(() => !popup.webContents.isLoadingMainFrame())
    await pause(350)
    assert.equal(popup.isVisible(), false)
    report.checks.push('关闭途中收到新通知仍可显示；页面重载恢复当前通知，已关闭通知不会复活')

    trace('island compact, expanded, split, and return to original anchor')
    await js("window.electronAPI.config.set('notificationStyle','island')")
    const sendIsland = async (id, title) => {
      await js("window.electronAPI.notification.show(" + JSON.stringify({title, sessionId: id, content: '天台见，今晚的星星很亮。'}) + ")")
      await until(() => pjs("document.querySelector('.ooo-island .di-line b')?.textContent===" + JSON.stringify(title)))
    }
    const snap = async name => {
      await pjs("Promise.all(document.querySelector('.ooo-island').getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition || a.animationName==='di-arrive' || a.animationName==='di-bud').map(a=>a.finished.catch(()=>{}))).then(()=>true)")
      await pause(90)
      fs.writeFileSync(path.join(profile, 'island-' + name + '.png'), (await popup.webContents.capturePage()).toPNG())
    }
    const tap = async selector => {
      report.lastControl = selector
      const point = await until(() => pjs("(()=>{const el=document.querySelector("+JSON.stringify(selector)+"); if(!el||el.disabled)return null;const r=el.getBoundingClientRect();const x=Math.round(r.x+r.width/2),y=Math.round(r.y+r.height/2);return el.contains(document.elementFromPoint(x,y))?{x,y}:null})()"), 1500)
      for (const type of ['mouseDown','mouseUp']) popup.webContents.sendInputEvent({type,x:point.x,y:point.y,button:'left',clickCount:1})
    }
    const waitIdle = () => until(() => pjs("!!document.querySelector('.si-standby')"))
    trace('pinned island uses the same real notification window with no message')
    await waitIdle()
    await snap('idle')
    assert.ok(popup.isVisible())
    assert.match(await pjs("document.querySelector('.si-face strong').textContent"), /^\d\d:\d\d$/)
    await js("window.electronAPI.config.set('notificationEnabled',false)")
    await pause(160)
    await waitIdle()
    await js("window.electronAPI.config.set('notificationEnabled',true)")
    await tap('.si-face')
    await until(() => pjs("document.querySelector('.si-standby')?.dataset.expanded==='true'"))
    await snap('tools')
    await tap('.si-focus')
    await until(() => pjs("!!document.querySelector('.si-play')"))
    await tap('.si-durations button:first-child')
    await tap('.si-play')
    await until(() => pjs("document.querySelector('.si-standby')?.dataset.running==='true'"))
    await pause(1100)
    await snap('countdown')
    await tap('.si-play')
    await until(() => pjs("document.querySelector('.si-standby')?.dataset.running==='false'"))
    const pausedTime = await pjs("document.querySelector('.si-time b').textContent")
    assert.match(pausedTime, /^00:5[0-9]$/)
    await tap('.si-fold')
    await pause(580)
    await snap('paused')
    popup.webContents.sendInputEvent({type:'mouseMove',x:2,y:2})
    await sendIsland('synthetic-a', '晚风')
    await snap('compact')
    assert.equal(popup.getBounds().x, area.x + Math.floor((area.width - 392) / 2))
    assert.equal(popup.getBounds().y, area.y + 2)
    assert.equal(await pjs("getComputedStyle(document.querySelector('.di-text')).opacity"),'0')
    await sendIsland('synthetic-a','晚风 · 更新')
    assert.equal(await pjs("!!document.querySelector('.di-mini')"),false)
    await sendIsland('synthetic-b','夏日')
    // The desktop cursor may already be hovering over the island.
    popup.webContents.sendInputEvent({type:'mouseMove',x:2,y:2})
    await until(()=>pjs("document.querySelector('.ooo-island')?.dataset.expanded==='false'"))
    await snap('split')
    await tap('.di-mini')
    await until(()=>pjs("document.querySelector('.di-line b')?.textContent==='晚风 · 更新'"))
    await tap('.di-face')
    await until(()=>pjs("document.querySelector('.ooo-island')?.dataset.expanded==='true'"))
    await snap('expanded')
    await tap('.di-swap')
    await until(()=>pjs("document.querySelector('.di-line b')?.textContent==='夏日'"))
    await tap('.di-less')
    await pause(530)
    assert.equal(await pjs("document.querySelector('.ooo-island')?.dataset.expanded"),'false')
    await tap('.di-face')
    await pause(570)
    await tap('.di-close')
    trace('restore persistent timer after messages, reload, disable and re-enable')
    await waitIdle()
    assert.equal(await pjs("document.querySelector('.si-face strong').textContent"),pausedTime)
    popup.webContents.reload()
    await until(() => !popup.webContents.isLoadingMainFrame())
    await waitIdle()
    assert.equal(await pjs("document.querySelector('.si-face strong').textContent"),pausedTime)
    await pause(550)
    await tap('.si-face')
    await pause(570)
    await tap('.si-reset')
    await tap('.si-durations button:last-child')
    await tap('.si-play')
    await until(()=>pjs("document.querySelector('.si-time b')?.textContent==='00:01'"))
    await tap('.si-reset')
    trace('music, local cues and clock across an incoming notification')
    // Only substitute the media source. Use the actual standby delivery id,
    // notification IPC, controls, local LRC reader and desktop click regions.
    const wc = popup.webContents
    const send = wc.send
    let song = {title:'本地时间轴样例',artist:'oOo',titleOnly:true,player:'网易云音乐',
      cover:'',position:0,duration:0,playing:false,rate:1,updated:0}
    wc.send = function(channel, ...args) {
      if (channel==='notification:standby' && args[0]) args[0]={...args[0],song}
      return send.call(this,channel,...args)
    }
    try {
      await tap('.si-fold')
      await pause(560)
      popup.webContents.reload()
      await until(()=>pjs("document.querySelector('.si-mini-track')?.textContent==='本地时间轴样例'"))
      await snap('music-compact')
      await tap('.si-face')
      await until(()=>pjs("!!document.querySelector('.si-lrc')"))
      await snap('music')
      await pjs(String.raw`(()=>{const input=document.querySelector('.si-music input[type=file]');
        const d=new DataTransfer(); d.items.add(new File(['[00:00]标记一\n[00:02]\n[00:07]标记二\n[00:22]标记三'], 'demo.lrc'))
        input.files=d.files;input.dispatchEvent(new Event('change',{bubbles:true}))})()`)
      await until(()=>pjs("document.querySelector('.si-lyric').textContent==='标记一'"))
      await tap('[aria-label="下一句"]')
      await until(()=>pjs("document.querySelector('.si-lyric').textContent==='标记二'"))
      await tap('.si-offset')
      await until(()=>pjs("document.querySelector('.si-offset').textContent==='暂停'"))
      await snap('lyrics')
      await sendIsland('synthetic-song','音乐中断')
      await snap('interrupt')
      await tap('.di-face')
      await snap('interrupt-open')
      await tap('.di-close')
      await until(()=>pjs("document.querySelector('.si-mini-track')?.textContent==='标记二'"))
      await pause(570)
      await tap('.si-face')
      await until(()=>pjs("document.querySelector('.si-offset')?.textContent==='暂停'"))
      await snap('resumed')
      await tap('.si-offset')
      await until(()=>pjs("document.querySelector('.si-offset').textContent==='跟词'"))
      assert.ok(await pjs("document.querySelector('.si-timeline input').valueAsNumber>=8000"))
      await tap('[aria-label="解除歌词关联"]')
      await until(()=>pjs("!document.querySelector('.si-offset')"))
      song=null
    } finally { wc.send = send }
    report.checks.push('本地 LRC 导入、跨空行定位、消息打断后接续跟词、暂停与移除正常')
    await js("window.electronAPI.config.set('notificationIslandPinned',false)")
    await until(() => !popup.isVisible())
    await sendIsland('solo','只显示消息')
    await pause(590)
    await tap('.di-face')
    await pause(590)
    await tap('.di-close')
    await until(() => !popup.isVisible())
    await js("window.electronAPI.config.set('notificationIslandPinned',true)")
    await waitIdle()
    report.checks.push('未收消息即显示时钟，提醒开关独立，倒计时、秒表、消息后恢复、重载、常驻开关均正常')
    await js("window.electronAPI.config.set('notificationStyle','liquid')")
    await until(() => !popup.isVisible())
    await show('恢复通知位置')
    await pause(400)
    assert.equal(popup.getBounds().x, area.x + area.width - 344 - 20)
    await clickClose()
    await until(() => !popup.isVisible())
    report.checks.push('灵动岛居中、同会话替换、双岛切换、展开收起、关闭及原位置恢复')

    trace('explicit connection and uncertain delivery')
    let connects = 0, probes = 0, statuses = 0, sends = 0, firstMismatch = true
    for (const name of ['wechatSender:connect', 'wechatSender:status', 'wechatSender:send', 'wechatSender:disconnect']) ipcMain.removeHandler(name)
    ipcMain.handle('wechatSender:status', async (_event, request) => {
      statuses++
      return {success: request.session === 'friend' && request.token === 'synthetic-token-' + connects, mode: 'direct'}
    })
    ipcMain.handle('wechatSender:connect', async (_event, _session, allowSelection) => {
      if (!allowSelection) {
        probes++
        return {success:false, reason:'conversation-mismatch'}
      }
      if (firstMismatch) {
        firstMismatch = false
        return {success: false, reason: 'conversation-mismatch', error: '合成标题不匹配'}
      }
      return {success: true, token: 'synthetic-token-' + ++connects, mode: 'direct', canvas:true}
    })
    ipcMain.handle('wechatSender:send', async () => {
      sends++
      return sends === 1
        ? {success: false, recovering: true, error: '合成队列复查未通过，本次未发送'}
        : {success: false, uncertain: true, error: '合成结果未知，请先核对'}
    })
    ipcMain.handle('wechatSender:disconnect', async () => ({success: true}))
    await js("window.electronAPI.config.set('showWeChatComposer',true)")
    await js("location.hash='/chat'")
    await until(() => js("Boolean([...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')))"))
    await js("[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注')).click()")
    await until(() => js("Boolean(document.querySelector('.composer-surface textarea'))"))
    assert.equal(connects, 0)
    await js("(()=>{const el=document.querySelector('.composer-surface textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'保留的合成草稿');el.dispatchEvent(new Event('input',{bubbles:true}))})()")
    await until(() => js("!document.querySelector('.composer-send').disabled"))
    await js("document.querySelector('.composer-send').click()")
    await until(() => js("document.querySelector('.composer-status')?.textContent.includes('需要核对收件人')"))
    assert.equal(sends, 0)
    assert.equal(await js("document.querySelector('.composer-surface textarea').value"), '保留的合成草稿')
    assert.equal(await js("document.querySelector('.composer-connect').textContent.trim()"), '重新核对')
    await js("document.querySelector('.composer-connect').click()")
    await until(() => js("document.querySelector('.composer-status')?.textContent.includes('已连接微信')"))
    assert.equal(sends, 0)
    report.checks.push('标题不匹配时未发送，重新核对后保留草稿且不自动补发')
    const inputText = value => js("(()=>{const el=document.querySelector('.composer-surface textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,"+JSON.stringify(value)+");el.dispatchEvent(new Event('input',{bubbles:true}))})()")
    for (const value of ['行一\n行二','短句🙂','长'.repeat(161)]) {
      await inputText(value)
      await until(()=>js("document.querySelector('.composer-send').disabled && document.querySelector('.composer-bottom p').textContent.includes('兼容模式')"))
      await js("document.querySelector('.composer-surface textarea').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
      assert.equal(await js("document.querySelector('.composer-surface textarea').value"), value)
      assert.equal(sends,0)
    }
    await inputText('保留的合成草稿')
    await until(()=>js("!document.querySelector('.composer-send').disabled"))
    report.checks.push('微信兼容模式提前提示换行、特殊字符和字数限制，编辑后可继续发送')
    await js("document.querySelector('.composer-send').click()")
    await until(() => js("document.querySelector('.composer-bottom p')?.textContent.includes('合成队列')"))
    await js("window.dispatchEvent(new Event('focus'))")
    await pause(550)
    assert.ok(statuses >= 1, "focus must verify the active token")
    assert.equal(connects, 2)
    assert.equal(sends, 1)
    assert.equal(await js("document.querySelector('.composer-surface textarea').value"), '保留的合成草稿')
    await js("document.querySelector('.composer-send').click()")
    await until(() => js("document.querySelector('.composer-bottom p')?.textContent.includes('合成结果未知')"))
    assert.equal(await js("document.querySelector('.composer-send').disabled"), true)
    assert.equal(await js("document.querySelector('.composer-surface textarea').value"), '保留的合成草稿')
    await js("document.querySelector('.composer-connect').click()")
    await until(() => connects === 4)
    assert.equal(sends, 2)
    report.composer = {connections: connects, passiveProbes: probes, statusChecks: statuses, syntheticSubmissions: sends, realSubmissions: 0}
    report.checks.push('显式发送触发会话核对，失败后保留草稿，手动重连不重发')
    report.passed = true
  } catch (error) {
    report.error = String(error?.stack || error)
    if (win && !win.isDestroyed()) try { fs.writeFileSync(path.join(profile, 'popup-failure.png'), (await win.webContents.capturePage()).toPNG()) } catch {}
  } finally {
    if (reference && !reference.isDestroyed()) reference.destroy()
    fs.writeFileSync(path.join(profile, 'popup-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
