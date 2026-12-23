const assert = require('node:assert/strict')
const test = require('node:test')
const { buildSync } = require('esbuild')
const path = require('node:path')
const vm = require('node:vm')
const mod = { exports: {} }
const source = buildSync({
  entryPoints: [path.join(__dirname,'../src/components/LiquidGlass/opticalField.ts')],
  bundle: true, platform: 'node', format: 'cjs', write: false
}).outputFiles[0].text
vm.runInNewContext(source, { module: mod })
const { getOpticalField: field } = mod.exports
const offset = (f, x, y) => (Math.floor(y * f.h / f.height) * f.w + Math.floor(x * f.w / f.width)) * 4

for (const [profile, r] of [['faceted',17],['meniscus',24]]) {
  test(profile + ' keeps a neutral table and a transparent lighting plate across toast widths', () => {
    for (const width of [225, 270, 320, 396, 481]) {
      const f = field(width, 69, r, profile)
      assert.equal(field(width, 69, r, profile), f)
      for (let x = r; x < width - r; x += 3) for (let y = 18; y < 51; y += 2) {
        const i = offset(f, x, y)
        assert.deepEqual([...f.rays.slice(i, i + 4)], [128, 128, 128, 255])
        assert.equal(f.rim[i + 3], 0)
      }
      for (const [x, y, channel, sign] of [[width/2,1,1,1],[width/2,68,1,-1],[1,34,0,1],[width-1,34,0,-1]]) {
        const i = offset(f, x, y)
        assert.ok((f.rays[i+channel]-128)*sign>15)
        assert.equal(f.rays[i+1],f.rays[i+2])
        assert.ok(f.rim[i+3]>0)
      }
    }
  })
}
test('facets split the same edge into sloping planes while the curved surface stays continuous', () => {
  const a = field(396,69,17,'meniscus')
  const b = field(396,69,17,'faceted')
  const xValues = f => new Set(Array.from({length:340},(_,i) => f.rays[offset(f, i+28, 4)]))
  assert.ok(xValues(b).size >= 3)
  assert.equal(xValues(a).size,1)
  assert.equal(field(396,69,17,'meniscus'),a)
  assert.notEqual(a,b)
})
test('maps reject invalid sizes and limit memory for custom DPI, long messages and resizes', () => {
  for (const n of [NaN, Infinity, 0, -2]) assert.equal(field(396,n,12,'faceted'),null)
  const a = field(6000,2000,170,'faceted')
  assert.ok(a.w <= 640 && a.h <= 192)
  for (let w = 200; w < 207; w++) field(w,69,17,'faceted')
  assert.notEqual(field(6000,2000,170,'faceted'),a)
})
