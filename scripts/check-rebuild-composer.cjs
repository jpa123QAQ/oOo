const {test} = require('node:test'), assert = require('node:assert/strict')
const path = require('node:path'), vm = require('node:vm')
const {buildSync} = require('esbuild'), {parseHTML} = require('linkedom')
const {window, document} = parseHTML('<html><body></body></html>')
global.window = window; global.document = document
global.IS_REACT_ACT_ENVIRONMENT = true
const React = require('react'), {createRoot} = require('react-dom/client')
const {act} = React
const code = buildSync({entryPoints: [path.resolve(__dirname, '../src/components/WeChatComposer.tsx')], bundle: true, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', loader: {'.scss': 'empty'}, write: false}).outputFiles[0].text
const settingCode = buildSync({entryPoints: [path.resolve(__dirname, '../src/components/WeChatComposerSetting.tsx')], bundle: true, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', write: false}).outputFiles[0].text

async function fixture(options = {}) {
  const calls = [], errors = [], copied = []
  const listeners = new Set()
  const preferences = options.preferences ?? {}
  const notify = key => { for (const listener of listeners) listener({key}) }
  window.electronAPI = {config: {
    async get(key) { return preferences[key] },
    async set(key, value) {
      if (options.failSave) throw Error('fixture save failure')
      preferences[key] = value
      notify(key)
    },
    onChanged(handler) { listeners.add(handler); return () => listeners.delete(handler) }
  }, wechatSender: {
    async pick(session, kind) { return options.pick?.(session, kind) || {} },
    async clearAttachment() {},
    async connect(session, select) {
      calls.push(['connect', session, select])
      return options.connect?.() || {success: true, token: 'synthetic-token'}
    },
    async status(input) { if (options.status) return options.status(input); assert.fail('The composer must not poll in the background') },
    async send(input) { options.observe?.(input); calls.push(input.attachmentId ? ['file', input.attachmentId, input.text] : ['send', input.text]); return options.result || {success: true, message: '已提交给微信客户端'} },
    async handoff() { assert.fail('Send must not hand the draft back to the user') },
    async open() { assert.fail('Send must not trigger a separate open request') },
    async disconnect() { calls.push('disconnect'); return {success: true} }
  }}
  const load = script => {
    const module = {exports: {}}
    vm.runInNewContext(script, {module, exports: module.exports, window, document, Event: window.Event, CustomEvent: window.CustomEvent,
      crypto: global.crypto, TextEncoder, navigator: {clipboard: {async writeText(value) { copied.push(value) }}},
      console: {error: (...args) => errors.push(args)}, require})
    return module.exports.default
  }
  const container = document.createElement('div'); document.body.append(container)
  const root = createRoot(container), Composer = load(code)
  const Setting = options.withSetting ? load(settingCode) : null
  const props = {session: 'synthetic', name: '合成联系人', ...options.props}
  const render = extra => act(async () => root.render(React.createElement(React.Fragment, null,
    React.createElement(Composer, {...props, ...extra}), Setting && React.createElement(Setting))))
  const elementProps = selector => {
    const element = container.querySelector(selector)
    assert.ok(element, selector)
    return element[Object.keys(element).find(key => key.startsWith('__reactProps$'))]
  }
  const handler = (selector, name) => elementProps(selector)[name]
  const click = selector => act(async () => handler(selector, 'onClick')())
  await render()
  return {container, calls, errors, copied, render, click, elementProps,
    changeAccount: () => act(async () => notify('myAccountId')),
    setVisible: checked => act(async () => handler('#wechat-composer-toggle', 'onChange')({currentTarget: {checked}})),
    text: value => act(async () => handler('textarea', 'onChange')({target: {value}})),
    key: extra => act(async () => handler('textarea', 'onKeyDown')({key: 'Enter', shiftKey: false, nativeEvent: {isComposing: false}, keyCode: 13, repeat: false, preventDefault() {}, ...extra})),
    async close() { await act(async () => root.unmount()); container.remove() }
  }
}

test('appearance setting hides and restores the sender without changing the open conversation draft', async () => {
  const preferences = {}
  const t = await fixture({withSetting: true, preferences})
  try {
    assert.ok(t.container.querySelector('.wechat-composer'))
    assert.equal(t.container.querySelector('#wechat-composer-toggle').checked, true)
    await t.text('保留这条草稿')
    await t.setVisible(false)
    assert.equal(preferences.showWeChatComposer, false)
    assert.equal(t.container.querySelector('.wechat-composer'), null)
    assert.match(t.container.textContent, /已隐藏/)
    await t.setVisible(true)
    assert.equal(preferences.showWeChatComposer, true)
    assert.equal(t.elementProps('textarea').value, '保留这条草稿')
    await t.setVisible(false)
    assert.deepEqual(t.calls, [])
  } finally { await t.close() }

  const reopened = await fixture({withSetting: true, preferences})
  try {
    assert.equal(reopened.container.querySelector('#wechat-composer-toggle').checked, false)
    assert.equal(reopened.container.querySelector('.wechat-composer'), null)
    await reopened.setVisible(true)
    assert.ok(reopened.container.querySelector('.wechat-composer'))
  } finally { await reopened.close() }
})

test('a failed save keeps the previous sender visibility', async () => {
  const t = await fixture({withSetting: true, preferences: {showWeChatComposer: false}, failSave: true})
  try {
    await t.setVisible(true)
    assert.equal(t.container.querySelector('#wechat-composer-toggle').checked, false)
    assert.equal(t.container.querySelector('.wechat-composer'), null)
    assert.match(t.container.querySelector('[role="alert"]').textContent, /未能保存/)
  } finally { await t.close() }
})

test('opening and rendering chat never activates WeChat until the user connects', async () => {
  const t = await fixture()
  try {
    await t.render({name: '新的合成昵称'})
    assert.deepEqual(t.calls, [])
    await t.click('.composer-connect')
    assert.deepEqual(t.calls, [['connect', 'synthetic', true]])
    assert.match(t.container.textContent, /已连接微信/)
  } finally { await t.close() }
})

test('Enter requests background connection and a single send, excluding IME, Shift and key repeats', async () => {
  const t = await fixture()
  try {
    await t.text('合成文字')
    await t.key({repeat: true})
    await t.key({shiftKey: true})
    await t.key({nativeEvent: {isComposing: true}})
    assert.deepEqual(t.calls, [])
    await t.key()
    assert.deepEqual(t.calls, [['connect', 'synthetic', true], ['send', '合成文字']])
    assert.equal(t.container.querySelector('textarea').value, '')
  } finally { await t.close() }
})

test('an unknown outcome keeps the original draft and blocks further sending', async () => {
  const t = await fixture({result: {success: false, uncertain: true, disconnected: true, error: '发送结果待核对'}})
  try {
    await t.text('待核对'); await t.key(); await t.key()
    assert.equal(t.container.querySelector('textarea').value, '待核对')
    assert.match(t.container.textContent, /待核对/)
    assert.equal(t.container.querySelector('.composer-send').disabled, true)
    assert.equal(t.calls.filter(item => item[0] === 'send').length, 1)
  } finally { await t.close() }
})

test('missing controls retain the draft without any copy or open action', async () => {
  const t = await fixture({connect: () => ({success: false, mode: 'window', reason: 'composer-not-exposed', error: '当前微信未提供可后台操作的输入框和发送按钮，草稿已保留。'})})
  try {
    await t.text('第一行\n第二行🙂'); await t.key()
    assert.match(t.container.textContent, /微信未提供发送控件/)
    assert.deepEqual(t.calls, [['connect', 'synthetic', true]])
    assert.deepEqual(t.copied, [])
    assert.equal(t.container.querySelector('.composer-copy'), null)
    assert.deepEqual(t.calls, [['connect', 'synthetic', true]])
    assert.equal(t.container.querySelector('textarea').value, '第一行\n第二行🙂')
  } finally { await t.close() }
})

test('a window-only connection rechecks controls before sending the retained draft', async () => {
  let probes = 0
  const t = await fixture({
    connect: () => ++probes === 1
      ? {success: true, token: 'window-token', mode: 'window', message: '已检测到微信窗口。'}
      : {success: true, token: 'ready-token', mode: 'direct'}
  })
  try {
    await t.text('草稿保留在 oOo')
    await t.key()
    assert.match(t.container.textContent, /微信后台发送暂不可用/)
    assert.match(t.container.querySelector('.composer-send').textContent, /发送/)
    assert.deepEqual(t.calls, [['connect', 'synthetic', true]])
    assert.deepEqual(t.copied, [])
    assert.equal(t.container.querySelector('textarea').value, '草稿保留在 oOo')
    await t.key()
    assert.deepEqual(t.calls, [['connect', 'synthetic', true], ['connect', 'synthetic', true], ['send', '草稿保留在 oOo']])
    assert.equal(t.container.querySelector('textarea').value, '')
  } finally { await t.close() }
})

test('the send button connects and submits in one action with verified background controls', async () => {
  const t = await fixture({
    connect: () => ({success: true, token: 'prepared-token', mode: 'direct'})
  })
  try {
    await t.text('直接发送')
    await t.click('.composer-send')
    assert.match(t.container.textContent, /已提交给微信客户端/)
    assert.deepEqual(t.calls, [['connect', 'synthetic', true], ['send', '直接发送']])
    assert.equal(t.container.querySelector('textarea').value, '')
  } finally { await t.close() }
})

test('an account change invalidates an unfinished connection before it can send', async () => {
  let finish
  const t = await fixture({connect: () => new Promise(resolve => { finish = resolve })})
  try {
    await t.text('合成消息')
    await t.key()
    assert.equal(t.calls.length, 1)
    await t.changeAccount()
    await act(async () => finish({success: true, token: 'stale'}))
    assert.deepEqual(t.calls, [['connect', 'synthetic', true], 'disconnect'])
  } finally { await t.close() }
})

test('the composer does not repeat an uncertain submission after controls disappear', async () => {
  const t = await fixture({
    connect: () => ({success: true, token: 'ready-token', mode: 'direct'}),
    result: {success: false, mode: 'window', uncertain: true, error: '发送结果未知，请到微信核对。'}
  })
  try {
    await t.text('需要提交的草稿')
    await t.key()
    await t.key()
    assert.deepEqual(t.calls, [['connect', 'synthetic', true], ['send', '需要提交的草稿']])
    assert.match(t.container.textContent, /发送结果未知/)
    assert.equal(t.container.querySelector('textarea').value, '需要提交的草稿')
  } finally { await t.close() }
})

test('confirmed send stays confirmed when downstream refresh throws', async () => {
  const t = await fixture({props: {onSubmitted() { throw Error('fixture refresh failure') }}})
  try {
    await t.text('发送成功'); await t.key()
    assert.equal(t.errors.length, 1)
    assert.match(t.container.textContent, /已提交给微信客户端/)
    assert.equal(t.container.querySelector('textarea').value, '')
  } finally { await t.close() }
})

test('each Enter revalidates the current window and a stale connection never receives text', async () => {
  let attempt = 0
  const t = await fixture({connect: () => ++attempt === 2 ? {success:false, reason:'window-unavailable'} :
      {success:true, token:'fresh-'+attempt,mode:'direct'}})
  try {
    await t.text('第一条'); await t.key()
    await t.text('第二条'); await t.key()
    assert.equal(t.container.querySelector('textarea').value,'第二条')
    assert.equal(t.calls.filter(i=>i[0]==='send').length,1)
    await t.key()
    assert.deepEqual(t.calls.filter(i=>i[0]==='send'),[['send','第一条'],['send','第二条']])
    assert.equal(t.container.querySelector('textarea').value,'')
  } finally { await t.close() }
})

test('attachment selection, cancellation and removal never submit or lose a text draft', async () => {
  const t = await fixture({pick: (_, kind) => kind === 'file' ? {id:'file-id', name:'课件.pdf',size:20} : {}})
  try {
    await t.text('尚未提交的文字')
    await t.click('[aria-label="选择图片"]')
    assert.equal(t.elementProps('textarea').value, '尚未提交的文字')
    await t.click('[aria-label="选择文件"]')
    assert.match(t.container.textContent, /课件.pdf/)
    await t.click('[aria-label="移除附件"]')
    assert.deepEqual(t.calls, [])
    assert.equal(t.elementProps('textarea').value, '尚未提交的文字')
  } finally { await t.close() }
})
test('one image submission carries only its grant and preserves separate unsent text', async () => {
  const t = await fixture({pick: () => ({id:'image-id',name:'demo.png',size:600})})
  try {
    await t.text('草稿')
    await t.click('[aria-label="选择图片"]')
    await t.click('.composer-send')
    assert.deepEqual(t.calls,[['connect','synthetic',true],['file','image-id',undefined]])
    assert.equal(t.elementProps('textarea').value, '草稿')
  } finally { await t.close() }
})
test('uncertain file outcome never repeats the upload', async () => {
  const t = await fixture({pick: () => ({id:'one',name:'demo.txt',size:6}),result:{success:false,uncertain:true}})
  try {
    await t.click('[aria-label="选择文件"]')
    await t.click('.composer-send')
    await t.click('.composer-send')
    assert.equal(t.calls.filter(x=>x[0]==='file').length,1)
    assert.ok(t.container.querySelector('.composer-send').disabled)
  } finally { await t.close() }
})


test('focus revalidates a live binding without polling or re-sending drafts', async () => {
  let checks=0
  const t=await fixture({status: input=>{checks++;return {success:false, disconnected:true, error:'窗口已关闭'}}})
  try {
    await t.text('合成草稿')
    await t.click('.composer-connect')
    assert.equal(checks,0)
    await act(async()=>window.dispatchEvent(new window.Event('focus')))
    assert.equal(checks,1)
    assert.match(t.container.textContent,/窗口已关闭/)
    assert.equal(t.elementProps('textarea').value,'合成草稿')
    await t.render({session:'new'})
    assert.equal(t.elementProps('textarea').value,'')
    assert.equal(t.calls.filter(x=>x[0]==='send').length,0)
  } finally { await t.close() }
})
test('attachment key handler ignores repeats and never reuses uncertain grants', async () => {
  const t=await fixture({pick:()=>({id:'sample',name:'file.txt',size:12}),result:{success:false,uncertain:true}})
  try {
    await t.text('仍然保留')
    await t.click('[aria-label="选择文件"]')
    const key=(extra)=>act(async()=>t.elementProps('.composer-file').onKeyDown({key:'Enter',nativeEvent:{},preventDefault(){},...extra}))
    await key({repeat:true})
    await key({keyCode:229})
    assert.equal(t.calls.length,0)
    await key({})
    assert.equal(t.container.querySelector('.composer-file'),null)
    assert.equal(t.elementProps('textarea').value,'仍然保留')
    assert.equal(t.calls.filter(x=>x[0]==='file').length,1)
  } finally {await t.close()}
})

test('refused background paste keeps the attachment and requires deliberate assisted submission', async () => {
  const result={success:false, mode:'direct', reason:'controls-unavailable', error:'微信未接受后台粘贴，未点击发送。'}
  const t=await fixture({pick:()=>({id:'sample',name:'file.txt',size:12}),result})
  try {
    await t.text('独立草稿')
    await t.click('[aria-label="选择文件"]')
    await t.click('.composer-send')
    assert.match(t.container.textContent,/已连接微信 · 附件待粘贴/)
    await t.click('.composer-send')
    assert.equal(t.calls.filter(x=>x[0]==='file').length,1)
    result.success=true
    result.message='已提交'
    await act(async()=>t.elementProps('.composer-file').onKeyDown({key:'Enter',ctrlKey:true,nativeEvent:{},preventDefault(){}}))
    assert.equal(t.calls.filter(x=>x[0]==='file').length,2)
    assert.equal(t.elementProps('textarea').value,'独立草稿')
  }finally{await t.close()}
})

test('existing WeChat draft needs an explicit review click, never an Enter repeat',async()=>{
  const seen=[], result={success:false,matchingDraft:true,error:'核对已有草稿'}
  const t=await fixture({result,observe:r=>seen.push(r)})
  try{
    await t.text('6767676767')
    await t.key()
    assert.match(t.container.textContent,/发送已有草稿/)
    await t.key()
    assert.equal(seen.length,1)
    result.success=true
    await t.click('.composer-send')
    assert.equal(seen.length,2)
    assert.equal(seen[1].confirmDraft,true)
    assert.equal(t.elementProps('textarea').value,'')
  }finally{await t.close()}
})

test('temporary unreadability recovers on focus without sending or losing draft',async()=>{
  let checks=0
  const t=await fixture({status:async()=>++checks===1?{success:false,recovering:true,reason:'window-unavailable'}:{success:true}})
  try{
    await t.text('保留草稿');await t.click('.composer-connect')
    await act(async()=>window.dispatchEvent(new window.Event('focus')))
    assert.match(t.container.textContent,/等待微信恢复/)
    await act(async()=>window.dispatchEvent(new window.Event('focus')))
    assert.match(t.container.textContent,/已连接微信/)
    assert.equal(t.elementProps('textarea').value,'保留草稿')
    assert.equal(t.calls.filter(c=>c[0]==='send').length,0)
  }finally{await t.close()}
})
test('worker loss reconnects read-only and never submits automatically',async()=>{
  const t=await fixture({status:async()=>({success:false,disconnected:true})})
  try{
    await t.text('等用户发送');await t.click('.composer-connect')
    await act(async()=>window.dispatchEvent(new window.Event('focus')))
    await act(async()=>new Promise(r=>setTimeout(r,1000)))
    assert.deepEqual(t.calls.filter(c=>c[0]==='connect').map(c=>c[2]),[true,false])
    assert.equal(t.calls.filter(c=>c[0]==='send').length,0)
    assert.equal(t.elementProps('textarea').value,'等用户发送')
  }finally{await t.close()}
})

test('text drafts stay private to each chat, never auto-submit and clear on account change',async()=>{
  const t=await fixture()
  try {
    for(let i=0;i<30;i++){
      await t.render({session:'fake-'+i})
      assert.equal(t.elementProps('textarea').value,'')
      await t.text('独立草稿 '+i)
    }
    for(let i=29;i>=0;i--){
      await t.render({session:'fake-'+i})
      assert.equal(t.elementProps('textarea').value,'独立草稿 '+i)
    }
    await t.changeAccount()
    for(const i of [0,12,29]) {
      await t.render({session:'fake-'+i})
      assert.equal(t.elementProps('textarea').value,'')
    }
    assert.equal(t.calls.filter(x=>x[0]==='send').length,0)
    assert.deepEqual(t.copied,[])
  } finally { await t.close() }
})
test('switching away and back does not allow a second submit while the original is pending or uncertain', async()=>{
  let finish
  const t=await fixture({result:new Promise(resolve=>{finish=resolve})})
  try {
    await t.text('未核实')
    await t.key()
    await t.render({session:'elsewhere'})
    await t.text('另一条')
    await t.render({session:'synthetic'})
    assert.equal(t.elementProps('textarea').value,'未核实')
    assert.equal(t.elementProps('.composer-send').disabled,true)
    await t.key()
    await act(async()=>finish({success:false,uncertain:true}))
    assert.match(t.container.textContent,/待核对/)
    await t.key()
    assert.equal(t.calls.filter(x=>x[0]==='send').length,1)
    await t.render({session:'elsewhere'})
    assert.equal(t.elementProps('textarea').value,'另一条')
  } finally { await t.close() }
})
test('late success only clears its own submitted text and never revives an old account',async()=>{
  for(const changeAccount of [false,true]){
    let finish
    const t=await fixture({result:new Promise(resolve=>{finish=resolve})})
    try{
      await t.text('旧文本')
      await t.key()
      if(changeAccount)await t.changeAccount()
      await t.render({session:'second'})
      await t.text('新文本')
      await act(async()=>finish({success:true}))
      assert.equal(t.elementProps('textarea').value,'新文本')
      await t.render({session:'synthetic'})
      assert.equal(t.elementProps('textarea').value,'')
      await t.render({session:'second'})
      assert.equal(t.elementProps('textarea').value,'新文本')
    }finally{await t.close()}
  }
})
test('a switched-out draft never carries a picked file or its capability',async()=>{
 const t=await fixture({pick:()=>({id:'id',name:'sample.txt',size:6})})
 try {
  await t.text('仅保留文字')
  await t.click('[aria-label="选择文件"]')
  await t.render({session:'another'})
  await t.render({session:'synthetic'})
  assert.equal(t.elementProps('textarea').value,'仅保留文字')
  assert.equal(t.container.querySelector('.composer-file'),null)
  assert.equal(t.calls.filter(x=>x[0]==='file').length,0)
 }finally{await t.close()}
})
