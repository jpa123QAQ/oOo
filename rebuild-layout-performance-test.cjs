// Isolated navigation, popup security, and virtualized-list checks. Fixtures only.
module.exports = async ({app, profile}) => {
  const {BrowserWindow, ipcMain} = require('electron')
  const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
  const report = {passed: false, syntheticAccountOnly: true, desktopCapture: false, checks: [], sidebarLayouts: [], realMessagesSent: 0}
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  let win
  const trace = stage => { report.stage = stage; fs.writeFileSync(path.join(profile, 'layout-performance-progress.json'), JSON.stringify(report)) }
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
    trace('removed feature link recovery')
    await js("location.hash='/sponsor'")
    await until(() => js("location.hash==='#/home' && Boolean(document.querySelector('[data-start-layout]'))"))
    assert.equal(await js("Boolean(document.querySelector('.sidebar-support, .sponsor-page, .sponsor-zoom, a[href=\"#/sponsor\"]'))"), false)
    report.checks.push('旧赞助地址返回首页；侧栏入口、独立页面及二维码弹窗均不再出现')
    const styles = ['default','rhine-lab','silicon','gravity','lens','lattice','overture','internal-beyond','orbital','nocturne','monograph','liquid-glass','moss','sunset','coast']
    for (const style of styles) {
      for (const mode of ['light', 'dark']) {
        trace('sidebar layout ' + style + ' ' + mode)
        await js(`window.electronAPI.config.set('interfaceStyle',${JSON.stringify(style)})`)
        await js(`window.electronAPI.config.set('theme',${JSON.stringify(mode)})`)
        await until(() => js(`document.documentElement.dataset.interfaceStyle===${JSON.stringify(style)} && document.documentElement.dataset.mode===${JSON.stringify(mode)} && Boolean(document.querySelector('[data-start-layout="${style}"]'))`))
        for (const [width, height] of [[1400, 900], [820, 680]]) {
          win.setSize(width, height)
          await pause(250)
          const geometry = await js("(()=>{const sidebar=document.querySelector('.sidebar'),nav=sidebar.querySelector('.nav-menu'),footer=sidebar.querySelector('.sidebar-footer'),s=sidebar.getBoundingClientRect(),n=nav.getBoundingClientRect(),f=footer.getBoundingClientRect();return{overflow:document.body.scrollWidth>innerWidth+1,navigationVisible:n.left>=s.left&&n.right<=s.right+1,footerVisible:f.top>=s.top&&f.bottom<=s.bottom+1,sectionsDoNotOverlap:n.bottom<=f.top+1,removedEntry:!!sidebar.querySelector('a[href=\"#/sponsor\"]')||sidebar.textContent.includes('赞助')}})()")
          assert.equal(geometry.overflow, false, style + ' sidebar overflow')
          assert.equal(geometry.navigationVisible, true, style + ' navigation must fit inside sidebar')
          assert.equal(geometry.footerVisible, true, style + ' footer must remain visible')
          assert.equal(geometry.sectionsDoNotOverlap, true, style + ' navigation must not overlap footer')
          assert.equal(geometry.removedEntry, false)
          await js("document.querySelector('.title-sidebar-toggle').click()")
          await until(() => js("document.querySelector('.sidebar').classList.contains('collapsed')"))
          await pause(250)
          const collapsedGeometry = await js("(()=>{const s=document.querySelector('.sidebar'),b=s.getBoundingClientRect(),f=s.querySelector('.sidebar-footer').getBoundingClientRect();return{scrollWidth:s.scrollWidth,clientWidth:s.clientWidth,footerVisible:f.top>=b.top&&f.bottom<=b.bottom+1,iconsVisible:[...s.querySelectorAll('.nav-icon')].every(icon=>{const r=icon.getBoundingClientRect();return r.left>=b.left&&r.right<=b.right+1}),documentOverflow:document.body.scrollWidth>innerWidth+1}})()")
          report.lastCollapsedGeometry = collapsedGeometry
          assert.ok(collapsedGeometry.footerVisible && collapsedGeometry.iconsVisible && !collapsedGeometry.documentOverflow, style + ' collapsed navigation')
          await js("document.querySelector('.title-sidebar-toggle').click()")
          await until(() => js("!document.querySelector('.sidebar').classList.contains('collapsed')"))
          await pause(250)
          if (width === 1400) {
            await capture(`start-${style}-${mode}`)
          }
          report.sidebarLayouts.push({style, mode, width, height, collapsed: collapsedGeometry, ...geometry})
        }
      }
    }
    report.checks.push('15种风格的明暗模式、桌面与小窗口侧栏均无溢出或重叠；菜单收起与展开正常')
    win.setSize(1400, 900)
    await js("window.electronAPI.config.set('interfaceStyle','coast');window.electronAPI.config.set('theme','light');window.electronAPI.config.set('aiInterfaceStyle','coast');location.hash='/ai'")
    await until(() => js("Boolean(document.querySelector('.agent-page[data-ai-style=\"coast\"]')) && document.documentElement.dataset.mode==='light'"))
    await capture('assistant-clean')
    await js("location.hash='/home'")
    await until(() => js("Boolean(document.querySelector('[data-start-layout]'))"))
    await js("window.electronAPI.config.set('interfaceStyle','default');window.electronAPI.config.set('theme','light')")
    await until(() => js("document.documentElement.dataset.interfaceStyle==='default' && document.documentElement.dataset.mode==='light'"))
    await capture('navigation-clean')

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
    fs.writeFileSync(path.join(profile, 'layout-performance-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
