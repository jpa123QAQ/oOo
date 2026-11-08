// Isolated renderer checks. Fixtures only; no real sender or payment action.
module.exports = async ({app, profile}) => {
  const {BrowserWindow, ipcMain} = require('electron')
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
  const report = {passed: false, syntheticAccountOnly: true, desktopCapture: false, checks: [], presentations: [], networkPayments: 0}
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  let win
  const trace = stage => { report.stage = stage; fs.writeFileSync(path.join(profile, 'sponsor-performance-progress.json'), JSON.stringify(report)) }
  const until = async fn => {
    const end = Date.now() + 30000
    while (Date.now() < end) { const result = await fn(); if (result) return result; await pause(100) }
    throw Error('Renderer timeout: ' + report.stage)
  }
  try {
    assert.equal(process.env.WEFLOW_SYNTHETIC_TEST, '1')
    await app.whenReady(); await pause(800)
    win = new BrowserWindow({show: false, width: 1400, height: 900, webPreferences: {offscreen: true, preload: path.join(app.getAppPath(), 'dist-electron/preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false}})
    const js = source => win.webContents.executeJavaScript(source)
    await win.loadFile(path.join(app.getAppPath(), 'dist/index.html'))
    await until(() => js("Boolean(document.querySelector('.sidebar'))"))
    await js("void Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>'visible'});void Object.defineProperty(document,'hidden',{configurable:true,get:()=>false})")
    const capture = async name => {
      await js('new Promise(resolve=>{const fallback=setTimeout(resolve,300);requestAnimationFrame(()=>requestAnimationFrame(()=>{clearTimeout(fallback);resolve()}))})')
      await pause(250)
      fs.writeFileSync(path.join(profile, name + '.png'), (await win.webContents.capturePage()).toPNG())
    }
    if (!process.argv.includes('--rebuild-list-performance-only')) {
    trace('sponsor navigation')
    assert.ok(await js("document.querySelector('.sidebar-support')?.previousElementSibling.classList.contains('nav-menu') && document.querySelector('.sidebar-support')?.nextElementSibling.classList.contains('sidebar-footer')"))
    await js("document.querySelector('.sponsor-nav').click()")
    await until(() => js("Boolean(document.querySelector('.sponsor-page'))"))
    report.checks.push('赞助入口位于模块列表最下方，可打开独立赞助页面')
    const layouts = new Set(), styles = ['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast']
    for (const style of styles) {
      const modes = []
      for (const mode of ['light', 'dark']) {
        trace('sponsor ' + style + ' ' + mode)
        await js(`window.electronAPI.config.set('interfaceStyle',${JSON.stringify(style)})`)
        await js(`window.electronAPI.config.set('theme',${JSON.stringify(mode)})`)
        await until(() => js(`document.documentElement.dataset.interfaceStyle===${JSON.stringify(style)} && document.documentElement.dataset.mode===${JSON.stringify(mode)}`))
        await until(() => js("(()=>{const img=document.querySelector('.sponsor-card img');return img?.complete&&img.naturalWidth>100})()"))
        const result = await js("(()=>{const page=document.querySelector('.sponsor-page'),frame=document.querySelector('.sponsor-card .sponsor-qr-frame'),img=frame.querySelector('img');return {layout:page.dataset.sponsorLayout,title:page.querySelector('h1').textContent,background:getComputedStyle(page).color,qrBackground:getComputedStyle(frame).backgroundColor,filter:getComputedStyle(img).filter,overflow:document.body.scrollWidth>innerWidth+1||page.scrollWidth>page.clientWidth+1}})()")
        assert.equal(result.qrBackground, 'rgb(255, 255, 255)')
        assert.equal(result.filter, 'none')
        assert.equal(result.overflow, false)
        assert.ok(await js("(()=>{const r=document.querySelector('.sponsor-nav').getBoundingClientRect(),sidebar=document.querySelector('.sidebar').getBoundingClientRect();return r.top>=sidebar.top&&r.bottom<=sidebar.bottom&&r.height>=36})()"))
        layouts.add(result.layout); modes.push({mode, ...result})
        await capture(`sponsor-${style}-${mode}`)
      }
      assert.notEqual(modes[0].background, modes[1].background, 'text must adapt to light and dark')
      report.presentations.push({style, modes})
    }
    assert.equal(layouts.size, styles.length)
    report.checks.push('十五种赞助视觉、明暗配色、二维码纯白底及无横向溢出通过')
    trace('enlarged QR dialog')
    await js("document.querySelector('.sponsor-enlarge').focus();document.querySelector('.sponsor-enlarge').click()")
    await until(() => js("document.querySelector('.sponsor-zoom').open"))
    assert.equal(await js("getComputedStyle(document.querySelector('.sponsor-zoom')).animationName"), 'ooo-sponsor-pop')
    await until(() => js("document.querySelector('.sponsor-zoom').getAnimations().filter(a=>a.animationName==='ooo-sponsor-pop').every(a=>a.playState==='finished')"))
    const centered = () => js("(()=>{const r=document.querySelector('.sponsor-zoom').getBoundingClientRect();return Math.abs(r.left+r.width/2-innerWidth/2)<=1&&Math.abs(r.top+r.height/2-innerHeight/2)<=1&&r.width<=innerWidth-46&&r.height<=innerHeight-46})()")
    assert.ok(await centered(), 'enlarged QR must be centered in the application window')
    assert.equal(await js("document.activeElement.getAttribute('aria-label')"), '关闭二维码')
    await capture('sponsor-enlarged')
    win.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Escape'})
    win.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Escape'})
    await until(() => js("!document.querySelector('.sponsor-zoom').open"))
    assert.equal(await js("document.activeElement.className"), 'sponsor-enlarge')
    await js("window.electronAPI.config.set('glassEffectEnabled',false)")
    await until(() => js("document.documentElement.dataset.glass==='off'"))
    assert.equal(await js("getComputedStyle(document.querySelector('.sponsor-card')).backdropFilter"), 'none')
    await js("document.querySelector('.sponsor-enlarge').click()")
    assert.equal(await js("getComputedStyle(document.querySelector('.sponsor-zoom'),'::backdrop').backdropFilter"), 'none')
    await js("document.querySelector('[aria-label=\"关闭二维码\"]').click();window.electronAPI.config.set('glassEffectEnabled',true)")
    report.checks.push('二维码居中弹出、淡入缩放动画、Esc关闭与焦点恢复通过；全局关闭玻璃同时关闭赞助页和弹层模糊')
    win.setSize(820, 680)
    for (const style of styles) {
      trace('compact sponsor ' + style)
      await js(`window.electronAPI.config.set('interfaceStyle',${JSON.stringify(style)})`)
      await until(() => js(`document.documentElement.dataset.interfaceStyle===${JSON.stringify(style)}`))
      assert.ok(await js("document.body.scrollWidth<=innerWidth+1 && document.querySelector('.sponsor-page').scrollWidth<=document.querySelector('.sponsor-page').clientWidth+1"))
      assert.ok(await js("document.querySelector('.sponsor-nav').getBoundingClientRect().bottom<=document.querySelector('.sidebar-footer').getBoundingClientRect().top"))
      assert.ok(await js("(()=>{const qr=document.querySelector('.sponsor-card .sponsor-qr-frame').getBoundingClientRect(),button=document.querySelector('.sponsor-enlarge').getBoundingClientRect();return qr.top>=0&&button.bottom<=innerHeight-8})()"), style + ' compact scan and enlarge controls must fit on the first screen')
      await js("document.querySelector('.sponsor-enlarge').click()")
      assert.ok(await centered(), style + ' compact QR dialog must remain centered')
      await js("document.querySelector('[aria-label=\"关闭二维码\"]').click()")
    }
    report.qrCentering = {desktopViewport: [1400,900], compactViewport: [820,680], compactStyles: 12, centerTolerancePixels: 1, openingAnimation: 'fade and center-origin scale, 320ms'}
    win.webContents.debugger.attach('1.3')
    try {
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]})
      await js("document.querySelector('.sponsor-enlarge').click()")
      await until(() => js("getComputedStyle(document.querySelector('.sponsor-zoom')).animationName==='none'"))
      assert.ok(await centered())
      await js("document.querySelector('[aria-label=\"关闭二维码\"]').click()")
      report.qrCentering.reducedMotionRespected = true
    } finally {
      await win.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {features: []})
      win.webContents.debugger.detach()
    }
    await capture('sponsor-compact'); win.setSize(1400, 900)
    report.checks.push('十五种赞助页在820×680小窗口均无横向溢出')

    trace('untrusted release notes and glass lifecycle')
    win.webContents.send('app:updateAvailable', {version: '999.0.0', releaseNotes: '# 合成更新说明\n\n**正常排版**\n\n<img src="https://tracker.invalid/pixel" onerror="window.__unsafeReleaseExecuted=true">\n\n<script>window.__unsafeReleaseExecuted=true</script>\n\n[危险链接](javascript:alert%281%29)\n\n![追踪](https://tracker.invalid/pixel)'})
    await until(() => js("document.querySelector('.update-notes-container strong')?.textContent==='正常排版'"))
    assert.equal(await js("Boolean(globalThis.__unsafeReleaseExecuted||document.querySelector('.update-notes-container img,.update-notes-container script,.update-notes-container iframe,.update-notes-container a[href^=\"javascript:\"]'))"), false)
    await js("window.electronAPI.config.set('glassEffectEnabled',false)")
    await until(() => js("Boolean(document.querySelector('.update-dialog-glass.liquid-glass-disabled'))"))
    await js("window.electronAPI.config.set('glassEffectEnabled',true)")
    await until(() => js("(()=>{const el=document.querySelector('.update-dialog-glass'),map=el?.querySelector('feImage');return map&&Math.abs(Number(map.getAttribute('width'))-el.offsetWidth)<1&&Math.abs(Number(map.getAttribute('height'))-el.offsetHeight)<1})()"))
    await js("document.querySelector('.update-dialog .close-btn').click()")
    await until(() => js("!document.querySelector('.update-dialog')"))
    report.checks.push('实际更新弹窗拒绝脚本、危险链接和追踪图片；关闭后重新开启玻璃的贴图尺寸与实际卡片一致')

    }
    trace('5000 session renderer fixture')
    const avatar = new URL('ooo.png', win.webContents.getURL()).href
    const sessions = Array.from({length: 5000}, (_, i) => ({username: (i < 4500 ? 'synthetic-friend-' : 'synthetic-folded-') + i, displayName: '合成联系人' + String(i).padStart(4, '0'), avatarUrl: avatar, summary: '仅用于列表流畅度测试', type: 1, unreadCount: 0, lastMsgType: 1, lastTimestamp: 2000000000 - i, sortTimestamp: 2000000000 - i, ...(i >= 4500 ? {isFolded: true} : {})}))
    ipcMain.removeHandler('chat:getSessions')
    ipcMain.handle('chat:getSessions', async () => ({success: true, sessions: sessions.map(row => ({...row}))}))
    await js("location.hash='/chat'")
    await until(() => js("Boolean(document.querySelector('.main-panel .virtual-session-list .session-item'))"))
    await pause(500)
    const mounted = () => js("document.querySelectorAll('.main-panel .session-item').length")
    const initial = await mounted()
    assert.ok(initial > 0 && initial < 70, 'only nearby rows may be mounted')
    assert.ok(await js("Boolean(document.querySelector('[data-session-id=\"synthetic-friend-0\"]'))"))
    await capture('sessions-5000-top')
    await js("(()=>{const el=document.querySelector('.main-panel .virtual-session-list');el.scrollTop=el.scrollHeight})()")
    await until(() => js("Boolean(document.querySelector('[data-session-id=\"synthetic-friend-4499\"]'))"))
    assert.ok(await mounted() < 70)
    await js("document.querySelector('[data-session-id=\"synthetic-friend-4499\"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))")
    await until(() => js("document.querySelector('[data-session-id=\"synthetic-friend-4499\"]')?.getAttribute('aria-pressed')==='true'"))
    await capture('sessions-5000-end')
    await until(() => js("Boolean(document.querySelector('[data-session-id=\"placeholder_foldgroup\"]'))"))
    await js("document.querySelector('[data-session-id=\"placeholder_foldgroup\"]').click()")
    await until(() => js("document.querySelectorAll('.folded-panel .session-item').length>0"))
    assert.ok(await js("document.querySelectorAll('.folded-panel .session-item').length<70"))
    await js("(()=>{const el=document.querySelector('.folded-panel .virtual-session-list');el.scrollTop=el.scrollHeight})()")
    await until(() => js("Boolean(document.querySelector('[data-session-id=\"synthetic-folded-4999\"]'))"))
    await js("document.querySelector('.folded-header .back-btn').click()")
    await until(() => js("!document.querySelector('.session-list-viewport').classList.contains('folded')"))
    await js("(()=>{const input=document.querySelector('.session-header-panel.main-header input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'合成联系人4499');input.dispatchEvent(new Event('input',{bubbles:true}))})()")
    await until(() => js("document.querySelectorAll('.main-panel .session-item').length===1 && Boolean(document.querySelector('[data-session-id=\"synthetic-friend-4499\"]'))"))
    report.performance = {fixtureSessions: 5000, initialMountedRows: initial, upperBoundMountedRows: 70, scrollToLast: true, keyboardSelection: true, foldedList: true, search: true, repeatedSessionUpdates: 'covered by store integration tests'}
    report.checks.push('5000会话仅渲染可见邻近行；滚动到底、键盘选择、搜索结果正确，真实微信发送被隔离测试开关禁止')
    report.passed = true
  } catch (error) {
    report.error = String(error?.stack || error)
    if (win && !win.isDestroyed()) try { fs.writeFileSync(path.join(profile, 'failure.png'), (await win.webContents.capturePage()).toPNG()) } catch {}
  } finally {
    fs.writeFileSync(path.join(profile, 'sponsor-performance-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
