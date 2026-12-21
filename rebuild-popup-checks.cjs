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
      return {success: true, token: 'synthetic-token-' + ++connects, mode: 'direct'}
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
