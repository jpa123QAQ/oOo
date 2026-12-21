const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm')
const {EventEmitter} = require('node:events')
const {transformSync} = require('esbuild')

function fixture({glass = false, native = false} = {}) {
  const windows = [], handlers = new Map(), events = new EventEmitter(), timers = [], panels = []
  let captures = 0
  const config = {notificationEnabled: true, glassEffectEnabled: glass}
  class Window extends EventEmitter {
    constructor(options) {
      super(); this.options = options; this.size = [options.width, options.height]; this.visible = false; this.destroyed = false; this.position = [0, 0]; this.sent = []
      this.webContents = new EventEmitter()
      this.webContents.send = (channel, data) => this.sent.push({channel, data})
      this.webContents.setZoomFactor = () => {}
      windows.push(this)
    }
    loadURL() { this.webContents.emit('did-start-loading'); return Promise.resolve() }
    isDestroyed() { return this.destroyed }
    isVisible() { return this.visible }
    getSize() { return this.size }
    setSize(w, h) { this.size = [w, h] }
    setMinimumSize() {} setMaximumSize() {} setContentProtection() {} setIgnoreMouseEvents() {} setAlwaysOnTop() {}
    setPosition(x, y) { this.position = [x, y] }
    getPosition() { return this.position }
    getBounds() { return {x: 0, y: 0, width: this.size[0], height: this.size[1]} }
    showInactive() { this.visible = true }
    hide() { this.visible = false }
    destroy() { this.destroyed = true; this.emit('closed') }
  }
  const display = {id: 1, workArea: {x: 0, y: 40, width: 1440, height: 860}, size: {width: 1440, height: 900}, scaleFactor: 1}
  const imports = {
    electron: {BrowserWindow: Window, ipcMain: {handle: (key, fn) => handlers.set(key, fn), on: (key, fn) => events.on(key, fn)}, screen: {getPrimaryDisplay: () => display, getDisplayMatching: () => display, on() {}}, desktopCapturer: {getSources() { captures++; return new Promise(() => {}) }}},
    path,
    '../services/config': {ConfigService: {getInstance: () => ({get: key => config[key], isUnlocked: () => !config.locked})}},
    '@hicccc77/electron-liquid-glass': {isSupported: () => native, setWindowCapturePolicy: () => true, createPanel() { const panel = {hides: [], hide(ms) { this.hides.push(ms) }, show() {}, destroy() {}, setBounds() {}, setParams() {}, setLumaBands() {}, anchor() {}}; panels.push(panel); return panel }}
  }
  const module = {exports: {}}
  const context = {module, exports: module.exports, require: name => { assert.ok(name in imports, name); return imports[name] }, process: {platform: 'win32', env: {}, resourcesPath: 'C:/synthetic/resources'}, __dirname: 'C:/synthetic/dist-electron', console: {log() {}, warn() {}, error() {}}, Buffer, setTimeout(fn, delay) { const timer = {fn, delay, cancelled: false, unref() {}}; timers.push(timer); return timer }, clearTimeout(timer) { if (timer) timer.cancelled = true }}
  const file = path.resolve(__dirname, '../electron/windows/notificationWindow.ts')
  vm.runInNewContext(transformSync(fs.readFileSync(file, 'utf8'), {loader: 'ts', format: 'cjs', target: 'node22'}).code, context)
  const api = module.exports
  const ready = (win, session = 'renderer-one') => events.emit('notification:ready', {sender: win.webContents}, session)
  const close = (win, id) => handlers.get('notification:close')({sender: win.webContents}, id)
  return {api, windows, handlers, events, timers, panels, config, ready, close, captures: () => captures}
}
const message = title => ({sessionId: 'synthetic', title, content: '合成通知，无真实聊天内容'})

test('cold popup waits for its listener and delivers immediately without desktop capture or ready-to-show', async () => {
  const t = fixture({glass: true}); await t.api.registerNotificationHandlers()
  await t.api.showNotification(message('first'))
  const win = t.windows[0]
  assert.equal(win.options.webPreferences.backgroundThrottling, false)
  assert.equal(win.sent.length, 0); assert.equal(win.visible, false); assert.equal(t.captures(), 0)
  win.emit('ready-to-show')
  assert.equal(win.sent.length, 0)
  t.ready(win)
  assert.equal(win.sent.length, 1); assert.equal(win.sent[0].data.title, 'first'); assert.equal(win.visible, true)
  assert.equal(t.captures(), 0, 'a cold capture must never delay notification delivery')
  t.events.emit('notification:received', {sender: win.webContents}, win.sent[0].data.deliveryId)
  assert.equal(t.timers.filter(timer => !timer.cancelled && timer.delay !== 300).length, 0)
  t.api.destroyNotificationWindow()
})

test('a missing startup acknowledgement restores the latest popup once', async () => {
  const t = fixture()
  await t.api.registerNotificationHandlers()
  await t.api.showNotification(message('older'))
  await t.api.showNotification(message('latest'))
  const initial = t.windows[0]
  const timeout = t.timers.findLast(timer => !timer.cancelled && timer.delay === 1600)
  timeout.fn()
  assert.equal(initial.destroyed, true)
  assert.equal(t.windows.length, 2)
  const replacement = t.windows[1]
  t.ready(replacement)
  assert.equal(replacement.sent[0].data.title, 'latest')
  t.events.emit('notification:received', {sender: replacement.webContents}, replacement.sent[0].data.deliveryId)
  assert.equal(t.timers.some(timer => !timer.cancelled && timer.delay === 1600), false)
  t.api.destroyNotificationWindow()
})

test('an unread notification honors the locked account', async () => {
  const t = fixture()
  await t.api.registerNotificationHandlers()
  t.config.locked = true
  await t.api.showNotification({...message('unread'), channel: 'wechat-message'})
  assert.equal(t.windows.length, 0)
})

test('rapid cold notifications retain the latest; stale close, ACK and foreign renderers cannot hide its replacement', async () => {
  const t = fixture(); await t.api.registerNotificationHandlers()
  await t.api.showNotification(message('one')); await t.api.showNotification(message('two'))
  const win = t.windows[0]; t.ready(win)
  assert.equal(win.sent.length, 1); assert.equal(win.sent[0].data.title, 'two')
  const oldId = win.sent[0].data.deliveryId
  await t.api.showNotification(message('three'))
  const id = win.sent[1].data.deliveryId
  t.events.emit('notification:received', {sender: win.webContents}, oldId)
  await t.close(win, oldId)
  await t.handlers.get('notification:close')({sender: {}}, id)
  assert.equal(win.visible, true)
  t.ready(win, 'replacement-renderer')
  assert.equal(win.sent.at(-1).data.deliveryId, id)
  await t.close(win, id)
  assert.equal(win.visible, false)
  const count = win.sent.length; t.ready(win, 'after-close')
  assert.equal(win.sent.length, count, 'closed notifications must not return on reload')
  t.api.destroyNotificationWindow()
})

test('a hidden renderer reload replays its active delivery once and StrictMode does not restart its lifetime', async () => {
  const t = fixture(); await t.api.registerNotificationHandlers()
  await t.api.showNotification(message('reload'))
  const win = t.windows[0]; t.ready(win)
  const id = win.sent[0].data.deliveryId
  t.events.emit('notification:received', {sender: win.webContents}, id)
  t.ready(win)
  assert.equal(win.sent.length, 1)
  win.hide(); win.webContents.emit('did-start-loading')
  t.ready(win, 'renderer-two')
  assert.equal(win.visible, true); assert.equal(win.sent.length, 2); assert.equal(win.sent[1].data.deliveryId, id)
  t.api.destroyNotificationWindow()
  t.ready(win, 'late-destroyed-renderer')
  assert.equal(win.sent.length, 2)
})

test('prewarming also prepares plain popups and does not allocate glass or capture when disabled', async () => {
  const t = fixture(); await t.api.registerNotificationHandlers()
  const warm = t.timers.find(timer => timer.delay === 300)
  assert.ok(warm); warm.fn()
  assert.equal(t.windows.length, 1); assert.equal(t.captures(), 0); assert.equal(t.panels.length, 0)
  const win = t.windows[0]; t.ready(win)
  assert.equal(win.visible, false)
  await t.api.showNotification(message('warm'))
  assert.equal(t.windows.length, 1); assert.equal(win.visible, true); assert.equal(win.sent.length, 1)
  t.api.destroyNotificationWindow()
})

test('old glass exit callbacks cannot hide the current notification glass', async () => {
  const t = fixture({glass: true, native: true}); await t.api.registerNotificationHandlers()
  await t.api.showNotification(message('one'))
  const win = t.windows[0]; t.ready(win)
  const oldId = win.sent[0].data.deliveryId
  await t.api.showNotification(message('two'))
  const id = win.sent[1].data.deliveryId
  const payload = {deliveryId: id, dpr: 1, card: {x: 0, y: 0, width: 320, height: 90}, bands: []}
  t.events.emit('notification:glassRect', {sender: win.webContents}, payload)
  assert.equal(t.panels.length, 1)
  t.events.emit('notification:glassHide', {sender: win.webContents}, oldId)
  t.events.emit('notification:glassHide', {sender: {}}, id)
  assert.equal(t.panels[0].hides.length, 0)
  t.events.emit('notification:glassHide', {sender: win.webContents}, id)
  assert.deepEqual(t.panels[0].hides, [240])
  t.api.destroyNotificationWindow()
})

test('ink suppresses background sources and panels, switching back restores glass after idle', async () => {
  for (const native of [false, true]) {
    const t = fixture({glass:true, native})
    t.config.notificationStyle = 'ink'
    await t.api.registerNotificationHandlers()
    t.timers.find(x => x.delay === 300).fn()
    await t.api.showNotification(message('sample'))
    const win = t.windows[0]
    t.ready(win)
    assert.equal(win.sent[0].data.backdrop.native, false)
    assert.equal(win.sent[0].data.backdrop.sourceId, null)
    assert.equal(t.panels.length, 0)
    assert.equal(t.captures(), 0)
    for (const skin of ['crystal','frost','ink','liquid']) {
      t.config.notificationStyle = skin
      t.api.syncNotificationMaterial()
    }
    const active = t.timers.filter(timer => !timer.cancelled && timer.delay === 350)
    assert.equal(active.length, native ? 0 : 1)
    for (const timer of active) timer.fn()
    assert.equal(t.captures(), native ? 0 : 1)
    await t.api.showNotification(message('another'))
    assert.equal(win.sent.at(-1).data.backdrop.native, native)
    t.api.destroyNotificationWindow()
  }
})
