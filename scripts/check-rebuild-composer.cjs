const {test} = require('node:test'), assert = require('node:assert/strict')
const path = require('node:path'), vm = require('node:vm')
const {buildSync} = require('esbuild'), {parseHTML} = require('linkedom')
const {window, document} = parseHTML('<html><body></body></html>')
global.window = window; global.document = document
global.IS_REACT_ACT_ENVIRONMENT = true
const React = require('react'), {createRoot} = require('react-dom/client')
const {act} = React
const code = buildSync({entryPoints: [path.resolve(__dirname, '../src/components/WeChatComposer.tsx')], bundle: true, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.scss': 'empty'}, write: false}).outputFiles[0].text

async function fixture(options = {}) {
  let hidden = false, hooks = 0, sequence = 0
  const timers = new Map(), calls = [], errors = [], selectionAttempts = [], backgroundAttempts = [], copied = []
  Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => hidden ? 'hidden' : 'visible'})
  window.electronAPI = {config: {onChanged: () => () => {}}, wechatSender: {
    async connect(_session, allowSelection, prepareBackground) {
      calls.push('connect'); selectionAttempts.push(allowSelection); backgroundAttempts.push(prepareBackground)
      return options.connect?.(prepareBackground) || {success: true, token: 'synthetic-token'}
    },
    async status() { calls.push('status'); return options.status?.() || {success: true} },
    async send(input) { calls.push(['send', input.text]); return options.result || {success: true, message: '已提交给微信客户端'} },
    async disconnect() { calls.push('disconnect'); return {success: true} }
  }}
  const module = {exports: {}}
  vm.runInNewContext(code, {module, exports: module.exports, window, document, Event: window.Event, crypto: global.crypto, TextEncoder,
    navigator: {clipboard: {async writeText(value) { copied.push(value) }}},
    console: {error: (...args) => errors.push(args)},
    require: name => name === 'react' ? {...React, useRef(...args) { hooks++; return React.useRef(...args) }} : require(name),
    setTimeout(fn, delay) { const id = ++sequence; timers.set(id, {fn, delay}); return id }, clearTimeout: id => timers.delete(id)})
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container), Composer = module.exports.default
  const props = {session: 'synthetic', name: '合成联系人', ...options.props}
  const render = extra => act(async () => root.render(React.createElement(Composer, {...props, ...extra})))
  const handler = (selector, name) => {
    const element = container.querySelector(selector)
    assert.ok(element, selector)
    return element[Object.keys(element).find(key => key.startsWith('__reactProps$'))][name]
  }
  const click = selector => act(async () => handler(selector, 'onClick')())
  const tick = async () => {
    const next = timers.entries().next().value
    if (!next) return
    timers.delete(next[0]); await act(async () => next[1].fn())
  }
  await render()
  return {container, calls, errors, timers, selectionAttempts, backgroundAttempts, copied, hooks: () => hooks, render, tick, click,
    text: value => act(async () => handler('textarea', 'onChange')({target: {value}})),
    key: extra => act(async () => handler('textarea', 'onKeyDown')({key: 'Enter', shiftKey: false, nativeEvent: {isComposing: false}, keyCode: 13, repeat: false, preventDefault() {}, ...extra})),
    async visibility(value) { hidden = value; await act(async () => document.dispatchEvent(new window.Event('visibilitychange'))) },
    async close() { await act(async () => root.unmount()); container.remove() }
  }
}

test('unrelated timeline renders do not rerender or reconnect the composer', async () => {
  const t = await fixture()
  try {
    await t.tick()
    const hooks = t.hooks()
    for (let i = 0; i < 30; i++) await t.render()
    assert.equal(t.hooks(), hooks)
    assert.deepEqual(t.calls, ['connect'])
    await t.render({name: '新的合成昵称'})
    assert.match(t.container.textContent, /新的合成昵称/)
    assert.deepEqual(t.calls, ['connect'])
  } finally { await t.close() }
})

test('hidden composer has no polling timer; becoming visible resumes one check', async () => {
  const t = await fixture()
  try {
    await t.tick(); assert.equal(t.timers.size, 1)
    await t.visibility(true); assert.equal(t.timers.size, 0)
    for (let i = 0; i < 20; i++) await t.tick()
    assert.deepEqual(t.calls, ['connect'])
    await t.visibility(false); assert.equal(t.timers.size, 1)
    await t.tick(); assert.deepEqual(t.calls, ['connect', 'status'])
  } finally { await t.close() }
})

test('confirmed send stays confirmed when a downstream refresh callback throws', async () => {
  let refreshed = 0
  const t = await fixture({props: {onSubmitted() { refreshed++; throw Error('fixture refresh failure') }}})
  try {
    await t.tick(); await t.text('合成文字'); await t.click('.composer-send')
    assert.equal(refreshed, 1); assert.equal(t.errors.length, 1)
    assert.match(t.container.textContent, /已提交给微信客户端/)
    assert.doesNotMatch(t.container.textContent, /结果未知/)
    assert.equal(t.container.querySelector('textarea').value, '')
    assert.equal(t.container.querySelector('.composer-status').classList.contains('connected'), true)
    assert.equal(t.calls.filter(call => call === 'disconnect').length, 0)
    assert.equal(t.calls.filter(Array.isArray).length, 1)
  } finally { await t.close() }
})

test('Enter submits once while IME composition, Shift and key repeats do not submit', async () => {
  const t = await fixture()
  try {
    await t.tick(); await t.text('输入法合成文字')
    await t.key({nativeEvent: {isComposing: true}}); await t.key({keyCode: 229}); await t.key({shiftKey: true}); await t.key({repeat: true})
    assert.equal(t.calls.filter(Array.isArray).length, 0)
    await t.key(); assert.deepEqual(t.calls.filter(Array.isArray), [['send', '输入法合成文字']])
  } finally { await t.close() }
})

test('unknown outcome retains the draft and never automatically resubmits on visibility recovery', async () => {
  const t = await fixture({result: {success: false, uncertain: true, error: '发送结果未知，请核对'}})
  try {
    await t.tick(); await t.text('待核对文字'); await t.click('.composer-send')
    await t.visibility(true); await t.visibility(false)
    for (let i = 0; i < 20; i++) await t.tick()
    assert.equal(t.container.querySelector('textarea').value, '待核对文字')
    assert.equal(t.calls.filter(Array.isArray).length, 1)
    assert.equal(t.calls.filter(call => call === 'connect').length, 1)
    assert.equal(t.timers.size, 0)
    assert.equal(t.container.querySelector('.composer-copy'), null)
  } finally { await t.close() }
})

test('missing native controls prevent submission and allow explicitly copying the intact draft', async () => {
  const t = await fixture({connect: () => ({success: false, reason: 'controls-unavailable', error: '可复制草稿到微信发送。'})})
  try {
    await t.tick()
    await t.text('第一行\n第二行🙂')
    await t.key()
    assert.match(t.container.querySelector('.composer-status').textContent, /暂无法读取微信发送控件/)
    assert.equal(t.container.querySelector('.composer-send').hasAttribute('disabled'), false)
    assert.deepEqual(t.selectionAttempts, [false, false])
    assert.deepEqual(t.copied, [])
    await t.click('.composer-copy')
    assert.deepEqual(t.copied, ['第一行\n第二行🙂'])
    assert.equal(t.container.querySelector('textarea').value, '第一行\n第二行🙂')
    assert.equal(t.calls.filter(Array.isArray).length, 0)
    assert.ok([...t.timers.values()][0].delay <= 5000)
  } finally { await t.close() }
})

test('send connects immediately and submits only the explicit draft once', async () => {
  const t = await fixture()
  try {
    await t.text('连接后发送')
    await t.key()
    assert.deepEqual(t.calls, ['connect', ['send', '连接后发送']])
    assert.deepEqual(t.selectionAttempts, [false])
    assert.deepEqual(t.backgroundAttempts, [true])
    assert.equal(t.container.querySelector('textarea').value, '')
  } finally { await t.close() }
})

test('an explicit background reconnect queued during an automatic probe is honored once', async () => {
  let finish
  const t = await fixture({connect: background => background
    ? {success: true, token: 'recovered-token'}
    : new Promise(resolve => { finish = resolve })})
  try {
    await t.text('保留原稿')
    const next = t.timers.entries().next().value
    t.timers.delete(next[0])
    await act(async () => { void next[1].fn() })
    assert.equal(t.container.querySelector('.composer-connect').hasAttribute('disabled'), false)
    await t.click('.composer-connect')
    await act(async () => finish({success: false, reason: 'controls-unavailable'}))
    assert.deepEqual(t.backgroundAttempts, [false, true])
    assert.match(t.container.querySelector('.composer-status').textContent, /已连接微信/)
    assert.equal(t.container.querySelector('textarea').value, '保留原稿')
    assert.equal(t.calls.filter(Array.isArray).length, 0)
  } finally { await t.close() }
})

test('send joins a pending auto-connection once and drops a stale draft', async () => {
  for (const edited of [false, true]) {
    let finish
    const t = await fixture({connect: () => new Promise(resolve => { finish = resolve })})
    try {
      await t.text('初始文字')
      const next = t.timers.entries().next().value
      t.timers.delete(next[0])
      await act(async () => { void next[1].fn() })
      assert.equal(t.calls.filter(call => call === 'connect').length, 1)
      const send = t.click('.composer-send')
      await send
      if (edited) await t.text('修改后的草稿')
      await act(async () => finish({success: true, token: 'pending-token'}))
      assert.deepEqual(t.calls, edited ? ['connect'] : ['connect', ['send', '初始文字']])
      assert.equal(t.container.querySelector('textarea').value, edited ? '修改后的草稿' : '')
    } finally { await t.close() }
  }
})

test('an explicit send upgrades a pending passive connection once when WeChat is minimized', async () => {
  let finish
  const t = await fixture({connect: background => background ? {success: true, token: 'background-token'} : new Promise(resolve => { finish = resolve })})
  try {
    await t.text('仅发送一次')
    const next = t.timers.entries().next().value
    t.timers.delete(next[0])
    await act(async () => { void next[1].fn() })
    await t.click('.composer-send')
    await act(async () => finish({success: false, reason: 'window-unavailable'}))
    assert.deepEqual(t.backgroundAttempts, [false, true])
    assert.deepEqual(t.selectionAttempts, [false, false])
    assert.deepEqual(t.calls, ['connect', 'connect', ['send', '仅发送一次']])
  } finally { await t.close() }
})

test('a lost connection can be rechecked directly while the existing draft stays available', async () => {
  const t = await fixture({status: () => ({success: false, recovering: true, reason: 'conversation-mismatch', error: '请打开当前所选会话。'})})
  try {
    await t.tick()
    await t.text('等待重新连接')
    await t.tick()
    assert.match(t.container.querySelector('.composer-connect').textContent, /重新连接/)
    assert.equal(t.container.querySelector('.composer-send').hasAttribute('disabled'), false)
    assert.equal(t.calls.filter(Array.isArray).length, 0)
    await t.click('.composer-connect')
    assert.deepEqual(t.selectionAttempts, [false, false])
    assert.equal(t.container.querySelector('textarea').value, '等待重新连接')
    assert.equal(t.container.querySelector('.composer-send').hasAttribute('disabled'), false)
    assert.equal(t.calls.filter(Array.isArray).length, 0)
  } finally { await t.close() }
})
