const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const path = require('node:path')
const { buildSync } = require('esbuild')
const source = buildSync({ entryPoints: [path.resolve(__dirname, '../src/components/LiquidGlass/glassPointer.ts')], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text

function fixture(mode = 'fluid') {
  class Events {
    listeners = new Map()
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn) }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn) }
    emit(type, fields = {}) { const event = { target: this, pointerId: 1, isPrimary: true, button: 0, buttons: 0, clientX: 60, clientY: 35, ...fields }; for (const fn of [...(this.listeners.get(type) || [])]) fn(event) }
    count() { return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0) }
  }
  const values = new Map(), frames = new Map(), media = new Events(), doc = new Events(), view = new Events()
  let next = 0, measured = 0, observed = 0, observer
  class Element extends Events {
    style = { transformOrigin: '18% 20%', getPropertyValue: key => values.get(key) || '', setProperty: (key, value) => values.set(key, value) }
    ownerDocument = doc
    contains(node) { return node === this }
    closest() { return this.editable ? this : null }
    getBoundingClientRect() { measured++; return { left: 10, top: 10, width: 100, height: 50 } }
  }
  Object.assign(view, { Node: Element, Element, matchMedia: () => media, requestAnimationFrame(fn) { const id = ++next; frames.set(id, fn); return id }, cancelAnimationFrame(id) { frames.delete(id) } })
  Object.assign(doc, { defaultView: view, hidden: false })
  media.matches = false
  const module = { exports: {} }
  vm.runInNewContext(source, { module, exports: module.exports, ResizeObserver: class { constructor(fn) { observer = fn } observe() { observed++ } disconnect() { observed-- } } })
  const element = new Element(), cleanup = module.exports.bindGlassPointer(element, mode)
  return { element, view, doc, media, values, frames, cleanup, measured: () => measured, observed: () => observed, resize: () => observer(), flush() { const batch = [...frames.values()]; frames.clear(); batch.forEach(fn => fn()) } }
}

test('glass pointer coalesces bursts, caches bounds and has no idle frame loop', () => {
  const t = fixture()
  for (let i = 0; i < 100; i++) t.element.emit('pointermove', { clientX: 10 + i })
  assert.equal(t.frames.size, 1); assert.equal(t.measured(), 0)
  t.flush(); assert.equal(t.values.get('--light-x'), '99.00%'); assert.equal(t.measured(), 1); assert.equal(t.frames.size, 0)
  t.element.emit('pointermove', { clientX: 1000, clientY: -20 }); t.flush()
  assert.equal(t.values.get('--light-x'), '100.00%'); assert.equal(t.values.get('--light-y'), '0.00%'); assert.equal(t.measured(), 1)
  t.cleanup()
})
test('release outside the window cancels queued deformation and restores its origin', () => {
  const t = fixture(); t.element.emit('pointerdown', { buttons: 1 }); t.flush()
  assert.equal(t.values.get('--fluid-sy'), '.96'); assert.notEqual(t.element.style.transformOrigin, '18% 20%')
  t.element.emit('pointermove', { buttons: 1, clientX: 90 }); t.view.emit('pointerup')
  assert.equal(t.frames.size, 0); assert.equal(t.values.get('--fluid-sy'), '1'); assert.equal(t.element.style.transformOrigin, '18% 20%')
  assert.equal(t.view.listeners.get('pointerup').size, 0); t.cleanup()
})
test('right clicks, secondary touches and editable fields do not deform glass', () => {
  const t = fixture()
  t.element.emit('pointerdown', { button: 2, buttons: 2 }); t.element.emit('pointerdown', { isPrimary: false, buttons: 1 })
  t.element.editable = true; t.element.emit('pointerdown', { buttons: 1 })
  assert.equal(t.frames.size, 0); assert.equal(t.values.has('--fluid-sy'), false); t.cleanup()
})
test('another pointer cannot release a primary press and blur always restores it', () => {
  const t = fixture(); t.element.emit('pointerdown', { buttons: 1 }); t.view.emit('pointerup', { pointerId: 2 })
  assert.equal(t.values.get('--fluid-sy'), '.96'); t.view.emit('blur')
  assert.equal(t.values.get('--fluid-sy'), '1'); assert.equal(t.frames.size, 0); t.cleanup()
})
test('reduced motion and hidden windows stop pending pointer work', () => {
  const t = fixture(); t.element.emit('pointerdown', { buttons: 1 }); t.media.matches = true; t.media.emit('change')
  assert.equal(t.frames.size, 0); assert.equal(t.values.get('--fluid-sy'), '1')
  t.element.emit('pointerdown', { buttons: 1 }); t.element.emit('pointermove'); assert.equal(t.frames.size, 0)
  t.media.matches = false; t.element.emit('pointerdown', { buttons: 1 }); t.doc.hidden = true; t.doc.emit('visibilitychange')
  assert.equal(t.values.get('--fluid-sy'), '1'); assert.equal(t.frames.size, 0); t.cleanup()
})
test('native material follows reflection without moving or scaling the backdrop', () => {
  const t = fixture('none'); t.element.emit('pointerdown', { buttons: 1 }); t.flush()
  assert.ok(t.values.has('--reflection-angle')); assert.equal(t.values.has('--notify-press'), false)
  assert.equal(t.values.has('--fluid-sx'), false); assert.equal(t.values.has('--fluid-tx'), false); t.cleanup()
})
test('toast press uses a single scale and missing physical release resets it', () => {
  const t = fixture('press'); t.element.emit('pointerdown', { buttons: 1 })
  assert.equal(t.values.get('--notify-press'), '.975'); assert.equal(t.values.has('--fluid-sy'), false)
  t.element.emit('pointermove', { buttons: 0 }); t.flush(); assert.equal(t.values.get('--notify-press'), '1'); t.cleanup()
})
test('layout invalidation remeasures once and cleanup removes listeners and queued work', () => {
  const t = fixture(); t.element.emit('pointermove'); t.flush()
  t.view.emit('scroll'); t.element.emit('pointermove'); t.flush(); assert.equal(t.measured(), 2)
  t.resize(); t.element.emit('pointermove'); t.flush(); assert.equal(t.measured(), 3)
  t.element.emit('pointerdown', { buttons: 1 }); t.cleanup()
  assert.equal(t.observed(), 0); assert.equal(t.frames.size, 0)
  assert.equal(t.view.count() + t.doc.count() + t.media.count() + t.element.count(), 0)
})

test('rim energy peaks near the glass edge, resets on leave and never moves content', () => {
  const t = fixture('none')
  t.element.emit('pointerenter', { clientX:60, clientY:35 }); t.flush()
  const centre = Number(t.values.get('--rim-energy'))
  t.element.emit('pointermove', { clientX:10, clientY:35 }); t.flush()
  const edge = Number(t.values.get('--rim-energy'))
  assert.ok(centre > 0 && centre < edge && edge <= 1)
  t.element.emit('pointermove', { clientX:60, clientY:10 }); t.flush()
  assert.equal(Number(t.values.get('--rim-energy')),edge)
  assert.equal(t.values.has('--fluid-tx'),false)
  t.element.emit('pointerleave')
  assert.equal(Number(t.values.get('--rim-energy')),.64)
  assert.equal(t.frames.size,0)
  t.cleanup()
})

test('WebGL fallback stops its disposable track when a GPU context is unavailable', () => {
  const code=buildSync({entryPoints:[path.resolve(__dirname,'../src/components/LiquidGlass/glassStreamRenderer.ts')],bundle:true,platform:'node',format:'cjs',write:false}).outputFiles[0].text
  const module={exports:{}}
  vm.runInNewContext(code, {module,exports:module.exports,window:{devicePixelRatio:1}})
  let stops=0
  const track={stop(){stops++}}
  const canvas={getContext(type){assert.equal(type,'webgl2');return null}}
  assert.equal(module.exports.createGlassStreamRenderer({canvas,track}),null)
  assert.equal(stops,1)
})


// Exercise the same color engine as the native and WebGL popup, without
// accessing the desktop. A uniform field makes the optical density measurable.
function glassMaterial() {
  const src = buildSync({
    entryPoints:[path.join(__dirname,'../src/pages/useNotificationAdaptiveTheme.ts')],
    bundle:true, platform:'node', format:'cjs', external:['react'], write:false
  }).outputFiles[0].text
  const vars = new Map(), writes = []
  const module = { exports:{} }
  const style = { setProperty(k,v) { vars.set(k,v); writes.push(k) } }
  vm.runInNewContext(src, { module, require(){return {}}, document:{documentElement:{style}} })
  const apply = (engine, v) => engine.apply({ card:{ mean:[v,v,v],darkTail:v,lightTail:v } })
  return {make:module.exports.createAdaptiveThemeEngine,apply,vars,writes}
}
test('clear glass: readable backdrops transmit most of their color without redundant updates',()=>{
  const {make,apply,vars,writes}=glassMaterial()
  const e=make()
  for (const v of [24,235,20]) {
    apply(e,v)
    const alpha=Number(vars.get('--noti-tint').match(/[\d.]+/g)[3])
    assert.ok(alpha>0 && alpha<=0.06)
    const n=writes.length
    apply(e,v)
    assert.equal(writes.length,n)
  }
})
const catalogSource = buildSync({
  entryPoints: [path.resolve(__dirname, '../src/components/LiquidGlass/notificationMaterial.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false
}).outputFiles[0].text
const catalog = {exports:{}}
vm.runInNewContext(catalogSource, {module: catalog})
const {notificationStyles, notificationMaterials, normalizeNotificationStyle} = catalog.exports
test('notification material choices are unique, reversible, and tolerate existing configurations',()=>{
  assert.equal(new Set(notificationStyles).size, 7)
  assert.deepEqual([...notificationStyles].sort(), Object.keys(notificationMaterials).sort())
  for (const id of notificationStyles) assert.equal(normalizeNotificationStyle(id), id)
  for (const value of [null,undefined,'unknown','__proto__',{},0]) assert.equal(normalizeNotificationStyle(value),'liquid')
})
for (const id of notificationStyles.filter(id=>id!=='ink' && id!=='island')) test(id+': foreground contrast survives the full grayscale ramp after CSS rounding',()=>{
  const {make,apply,vars}=glassMaterial()
  const lin=v=>v/255<=.04045?v/3294.6:((v/255+.055)/1.055)**2.4
  const light=([r,g,b])=>lin(r)*.2126+lin(g)*.7152+lin(b)*.0722
  const color=key=>vars.get(key).match(/[\d.]+/g).map(Number)
  for(let i=0;i<256;i++){
    apply(make(notificationMaterials[id]),i)
    const tint=color('--noti-tint')
    const base=light(tint.slice(0,3).map(c=>c*tint[3]+i*(1-tint[3])))
    for(const key of ['--noti-title-color','--noti-body-color']){
      const ink=light(color(key))
      const ratio=(.05+Math.max(base,ink))/(.05+Math.min(base,ink))
      // The output is rounded to integer RGB channels and a 2-digit alpha.
      assert.ok(ratio>=4.4,'gray '+i+' ratio '+ratio)
    }
  }
})

test('only complex backgrounds need the local text cushion, reflections use the existing scene sample', () => {
  const {make,vars,writes}=glassMaterial()
  for (const skin of ['liquid','crystal']) {
    const engine = make(notificationMaterials[skin])
    const uniform = {mean:[25,28,50],darkTail:20,lightTail:45}
    const mixed = {mean:[25,28,50],darkTail:10,lightTail:240}
    engine.apply({card:uniform,title:uniform,body:uniform})
    assert.equal(vars.get('--noti-body-soften'),'transparent')
    assert.match(vars.get('--noti-environment'),/^rgb\(/)
    const count=writes.length
    engine.apply({card:uniform,title:uniform,body:uniform})
    assert.equal(writes.length,count)
    for (let pass=0; pass<3;pass++) engine.apply({card:uniform,title:uniform,body:mixed})
    assert.equal(vars.get('--noti-header-soften'),'transparent')
    assert.match(vars.get('--noti-body-soften'),/^rgba\(/)
  }
})
