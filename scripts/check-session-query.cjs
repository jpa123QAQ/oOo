// Run the real ChatPage search callbacks with an isolated clock and synthetic
// session rows. No React mount, Electron process, database or network is used.
const {test} = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const {transformSync} = require('esbuild')

const file = path.resolve(__dirname,'../src/pages/ChatPage.tsx')
const tree = ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX)
const component = tree.statements.find(node=>ts.isFunctionDeclaration(node) && node.name?.text==='ChatPage')
const callbacks = new Set([
  'handleSearch','handleCloseSearch','handleGlobalMsgSearch','handleCloseGlobalMsgSearch',
  'clearSessionSearch','handleSelectSession','ensureGlobalMsgSearchNotStale',
  'globalMsgSearchTimerRef','globalMsgSearchGenRef','pendingGlobalMsgSearchReplayRef','globalMsgPrefixCacheRef'
])
const declarations = []
for (const statement of [...tree.statements,...component.body.statements]) {
  if (ts.isFunctionDeclaration(statement) && /^(?:.*GlobalMsgSearch.*|sortMessagesByCreateTimeDesc)$/.test(statement.name?.text)) {
    declarations.push(statement.getText(tree))
  }
  if (!ts.isVariableStatement(statement)) continue
  for (const item of statement.declarationList.declarations) {
    if (callbacks.has(item.name.text) || /^GLOBAL_MSG_/.test(item.name.text)) {
      declarations.push('const ' + item.getText(tree))
    }
  }
}
let onChange
function findSearchInput(node) {
  if (ts.isJsxSelfClosingElement(node) && node.tagName.getText(tree)==='input') {
    const property = name=>node.attributes.properties.find(p=>p.name?.text===name)?.initializer?.expression
    if (property('value')?.getText(tree)==='searchKeyword') onChange = property('onChange')?.getText(tree)
  }
  ts.forEachChild(node,findSearchInput)
}
findSearchInput(component)
assert.ok(onChange,'ChatPage search input was not found')
const script = new vm.Script(transformSync(declarations.join('\n') +
  '\nglobalThis.handlers = {change:'+onChange+', select:handleSelectSession, close:handleCloseGlobalMsgSearch, replay:pendingGlobalMsgSearchReplayRef}',
  {loader:'tsx',target:'node20'}).code)

const session = username=>({username,displayName:'示例',lastTimestamp:100})
const result = (word,id)=>({success:true,messages:id?[{sessionId:id,localId:1,content:word,createTime:100}]:[]})
function deferred() {
  let resolve
  const promise = new Promise(done=>{resolve=done})
  return {promise,resolve}
}
function fixture(search=result) {
  let now=0, next=0
  const calls=[], timers=new Map(), state={}, sessionsRef={current:[session('one')]}
  const sandbox = {
    sessionsRef, isConnectedRef:{current:true}, searchKeywordRef:{current:''},
    OFFICIAL_ACCOUNTS_VIRTUAL_ID:'official_accounts_virtual',
    useRef:current=>({current}), useCallback:fn=>fn,
    compareGlobalMsgSearchShadow:()=>{},runLegacyGlobalMsgSearch:()=>{},shouldRunGlobalMsgShadowCompareSample:()=>false,
    clearMessageActionContext:()=>{},selectSessionById:id=>{state.selected=id},
    Date:{now:()=>now},
    setTimeout(fn,delay) { timers.set(++next,{fn,at:now+delay}); return next },
    clearTimeout(id) { timers.delete(id) },
    window:{electronAPI:{chat:{searchMessages:(word,id)=>{
      calls.push([word,id])
      return search(word,id)
    }}}}
  }
  for (const key of [
    'searchKeyword','globalMsgQuery','showGlobalMsgSearch','globalMsgSearching','globalMsgResults','globalMsgSearchError',
    'globalMsgSearchPhase','globalMsgIsBackfilling','globalMsgAuthoritativeSessionCount','foldedView','bizView','selectedBizAccount'
  ]) {
    sandbox['set'+key[0].toUpperCase()+key.slice(1)] = v=>{state[key]=typeof v==='function'?v(state[key]):v}
  }
  script.runInNewContext(sandbox)
  const {change,select,close,replay}=sandbox.handlers
  return {
    calls, state, timers, sessionsRef, replay, close, connected:sandbox.isConnectedRef,
    type:value=>change({target:{value},currentTarget:{value}}),
    open:id=>select(session(id)),
    results:()=>Array.from(state.globalMsgResults,msg=>[msg.sessionId,msg.content]),
    advance(ms) {
      now+=ms
      const work=[]
      for (const [id,timer] of timers) if (timer.at<=now) {
        timers.delete(id)
        work.push(timer.fn())
      }
      return Promise.all(work)
    }
  }
}

test('a new query immediately hides previous results and restarts the 500 ms wait', async()=>{
  const t=fixture()
  t.type('海边')
  await t.advance(500)
  assert.deepEqual(t.results(),[['one','海边']])
  t.type('灯')
  assert.deepEqual(t.results(),[])
  assert.equal(t.state.globalMsgSearching,true)
  await t.advance(499)
  t.type('灯塔')
  await t.advance(499)
  assert.equal(t.calls.length,2)
  t.sessionsRef.current=[session('two')]
  await t.advance(1)
  assert.deepEqual(t.calls.slice(2),[['灯塔',undefined],['灯塔','two']])
  assert.deepEqual(t.results(),[['two','灯塔']])
  assert.equal(t.state.globalMsgSearching,false)
  assert.equal(t.state.globalMsgSearchPhase,'done')
})

test('late seed failures and late successful backfill cannot replace newer results', async()=>{
  for (const delay of ['seed','backfill']) {
    const gate=deferred(), started=deferred()
    const t=fixture((word,id)=>{
      if (word==='旧' && (id?'backfill':'seed')===delay) {
        started.resolve()
        return gate.promise
      }
      return result(word,id || 'one')
    })
    t.type('旧')
    const old=t.advance(500)
    await started.promise
    t.type('新')
    assert.deepEqual(t.results(),[])
    assert.equal(t.state.globalMsgSearching,true)
    await t.advance(500)
    gate.resolve(delay==='seed'?{success:false,error:'模拟旧查询超时'}:result('旧','one'))
    await old
    assert.deepEqual(t.results(),[['one','新']])
    assert.equal(t.state.globalMsgSearchError,null)
    assert.equal(t.state.globalMsgSearchPhase,'done')
    assert.equal(t.state.globalMsgSearching,false)
  }
})

test('opening either virtual entry clears both search fields and cancels pending lookups', async()=>{
  for (const [id,view] of [['placeholder_foldgroup','foldedView'],['official_accounts_virtual','bizView']]) {
    const t=fixture()
    t.type('示例')
    await t.advance(180)
    t.open(id)
    assert.equal(t.state[view],true)
    assert.equal(t.state.selected,undefined)
    assert.equal(t.state.searchKeyword,'')
    assert.equal(t.state.globalMsgQuery,'')
    assert.equal(t.state.showGlobalMsgSearch,false)
    assert.equal(t.state.globalMsgSearching,false)
    assert.equal(t.state.globalMsgSearchPhase,'idle')
    assert.equal(t.timers.size,0)
    await t.advance(500)
    assert.deepEqual(t.calls,[])
  }
})

test('blanking or closing the search while data is in flight prevents a late replay', async()=>{
  for (const cancel of [t=>t.type('   '),t=>t.close(),t=>t.open('placeholder_foldgroup')]) {
    const gate=deferred()
    const t=fixture(()=>gate.promise)
    t.type('日落')
    const pending=t.advance(500)
    cancel(t)
    gate.resolve(result('日落','one'))
    await pending
    assert.equal(t.replay.current,null)
    assert.equal(t.state.showGlobalMsgSearch,false)
    assert.equal(t.state.globalMsgSearching,false)
    assert.deepEqual(t.results(),[])
    assert.equal(t.calls.length,1)
  }
})

test('the seed can rule out empty sessions without disabling fallback for older providers', async()=>{
  for (const withHints of [true,false]) {
    const t=fixture((word,id)=>{
      if (id===undefined && withHints) return {...result(word,'one'),emptySessionIds:['two']}
      return result(word,id==='two'?undefined:id)
    })
    t.sessionsRef.current=[session('one'),session('two'),session('three')]
    t.type('月亮')
    await t.advance(500)
    assert.deepEqual(t.calls.map(([,id])=>id),withHints?[undefined,'one','three']:[undefined,'one','two','three'])
    assert.deepEqual(t.results(),[['one','月亮'],['three','月亮']])
  }
})

test('disconnecting during the wait defers only the latest term, closing cancels replay', async()=>{
  const t=fixture()
  t.type('   清晨   ')
  assert.equal(t.state.globalMsgQuery,'清晨')
  t.connected.current=false
  await t.advance(500)
  assert.equal(t.replay.current,'清晨')
  assert.equal(t.state.globalMsgSearching,false)
  assert.deepEqual(t.calls,[])
  t.type('窗外')
  assert.equal(t.replay.current,'窗外')
  t.open('official_accounts_virtual')
  assert.equal(t.replay.current,null)
  assert.deepEqual(t.calls,[])
})

test('the seed wins over a contradictory empty hint for the same session',async()=>{
  const t=fixture((word,id)=>id?result('补全','one'):{...result('首批','one'),emptySessionIds:['one']})
  t.type('查找')
  await t.advance(500)
  assert.deepEqual(t.results(),[['one','补全']])
})

test('a longer keyword still checks a new session added while waiting',async()=>{
  const t=fixture((word,id)=>result(word,id || 'one'))
  t.type('风')
  await t.advance(500)
  t.type('风景')
  t.sessionsRef.current=[session('one'),session('two')]
  await t.advance(500)
  assert.deepEqual(t.results(),[['one','风景'],['two','风景']])
})
