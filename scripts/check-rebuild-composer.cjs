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
  const timers = new Map(), calls = [], errors = []
  Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => hidden ? 'hidden' : 'visible'})
  window.electronAPI = {config: {onChanged: () => () => {}}, wechatSender: {
    async connect() { calls.push('connect'); return {success: true, token: 'synthetic-token'} },
    async status() { calls.push('status'); return {success: true} },
    async send(input) { calls.push(['send', input.text]); return options.result || {success: true, message: '已提交给微信客户端'} },
    async disconnect() { calls.push('disconnect'); return {success: true} }
  }}
  const module = {exports: {}}
  vm.runInNewContext(code, {module, exports: module.exports, window, document, Event: window.Event, crypto: global.crypto, TextEncoder,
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
  return {container, calls, errors, timers, hooks: () => hooks, render, tick, click,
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
  } finally { await t.close() }
})
