// Run against the packaged renderer, worker and popup, using the bundled synthetic account only.
module.exports = async ({app, profile}) => {
  const {BrowserWindow, ipcMain} = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  const {createHash} = require('node:crypto')
  const write = require('./rebuild-synthetic-writer.cjs')
  const report = {passed: false, syntheticAccountOnly: true, realMessagesSent: 0, timelineMs: [], popupMs: []}
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  let win, popup
  const until = async (check, label) => {
    const end = Date.now() + 15000
    do {
      const result = await check()
      if (result) return result
      await pause(20)
    } while (Date.now() < end)
    throw Error('Timed out waiting for ' + label)
  }
  try {
    assert.equal(process.env.WEFLOW_SYNTHETIC_TEST, '1')
    await app.whenReady()
    await until(() => ipcMain.listenerCount('notification:ready') > 0, 'notification handlers')
    // Use the production main window created by silentStartup. A second
    // renderer with the same account would independently report messages.
    win = await until(() => BrowserWindow.getAllWindows().find(candidate =>
      !candidate.isDestroyed() && candidate.webContents.getURL().includes('/dist/index.html')
    ), 'production main window')
    win.webContents.setBackgroundThrottling(false)
    win.setSize(1280, 820)
    const js = source => win.webContents.executeJavaScript(source)
    await until(() => js("location.hash === '#/home' && Boolean(document.querySelector('.studio-connection.online'))"), 'connected home')
    await js("window.__testVisibility='visible';window.__testFocus=true;Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.__testVisibility});document.hasFocus=()=>window.__testFocus;void(location.hash='/chat')")
    const select = "[...document.querySelectorAll('.session-item')].find(e=>e.innerText.includes('演示备注'))"
    await until(() => js("Boolean(" + select + ")"), 'synthetic chat')
    await js(select + ".click()")
    await until(() => js("Boolean(document.querySelector('.message-content-wrapper.loaded:not(.switching)'))"), 'timeline')
    await js("Promise.all([window.electronAPI.config.set('glassEffectEnabled',false),window.electronAPI.config.set('notificationEnabled',true)])")
    await pause(600)

    const table = 'Msg_' + createHash('md5').update('friend').digest('hex')
    for (let i = 0; i < 4; i++) {
      const text = '同秒时间线验证 ' + i
      const start = Date.now()
      write(profile, 'message/message_1.db', 'PRAGMA journal_mode=WAL; INSERT INTO "' + table + '"(local_id,create_time,real_sender_id,message_content) VALUES(' + (90 + i) + ",102,2,'" + text + "');")
      await until(() => js("document.querySelector('.message-list')?.innerText.includes(" + JSON.stringify(text) + ")"), 'same-second arrival')
      report.timelineMs.push(Date.now() - start)
    }

    // Leave the same conversation selected while the app becomes invisible.
    await js("window.__testVisibility='hidden';window.__testFocus=false;document.dispatchEvent(new Event('visibilitychange'))")
    for (let i = 0; i < 4; i++) {
      const text = '后台同秒通知 ' + i
      const start = Date.now()
      write(profile, 'session/session.db', "PRAGMA journal_mode=WAL; UPDATE SessionTable SET unread_count=unread_count+1,summary='" + text + "' WHERE username='friend';")
      popup = await until(() => BrowserWindow.getAllWindows().find(candidate =>
        !candidate.isDestroyed() && candidate.webContents.getURL().includes('#/notification-window')), 'notification window')
      await until(() => popup.isVisible() && popup.webContents.executeJavaScript(
        "document.querySelector('#notification-current .notification-toast-container.visible')?.innerText.includes(" + JSON.stringify(text) + ")"
      ), 'background same-second popup')
      report.popupMs.push(Date.now() - start)
    }
    await popup.webContents.executeJavaScript("document.querySelector('#notification-current .notification-close').click()")
    await until(() => !popup.isVisible(), 'popup closing')
    await js("window.__testVisibility='visible';window.__testFocus=true;document.dispatchEvent(new Event('visibilitychange'))")
    write(profile, 'session/session.db', "UPDATE SessionTable SET unread_count=unread_count+1,summary='当前正在阅读，无需弹窗' WHERE username='friend';")
    await until(() => js("document.querySelector('.session-item.active')?.innerText.includes('当前正在阅读，无需弹窗') || [...document.querySelectorAll('.session-item')].some(e=>e.innerText.includes('当前正在阅读，无需弹窗'))"), 'foreground session list')
    await pause(500)
    assert.equal(popup.isVisible(), false)
    report.sameForegroundConversationSuppressed = true
    report.passed = true
  } catch (error) {
    report.error = String(error)
    if (win && !win.isDestroyed()) {
      try {
        report.page = await win.webContents.executeJavaScript("({route:location.hash, sessions:[...document.querySelectorAll('.session-item')].map(item=>item.innerText.slice(0,80)), text:document.body.innerText.slice(0,400)})")
      } catch { /* Report the original failure. */ }
    }
  } finally {
    fs.writeFileSync(path.join(profile, 'incoming-checks-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}
