const {test} = require('node:test'), assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), crypto = require('node:crypto')
const {transformSync, buildSync} = require('esbuild')
const fingerprints = require('./fixtures/glass-displacement-pixels.json')
// Fingerprints were captured from the full-grid implementation before the
// symmetry optimization, covering odd centers, both optical profiles and caps.
test('optimized glass preserves all pixels, dimensions and strength in 26 pre-optimization reference maps', () => {
  const module = {exports: {}}, pixels = []
  const canvas = {getContext: () => ({createImageData: (w, h) => ({data: new Uint8ClampedArray(w * h * 4)}), putImageData: img => pixels.push(Buffer.from(img.data))}), toDataURL: () => 'data:synthetic'}
  const file = path.resolve(__dirname, '../src/components/LiquidGlass/lensDisplacementMap.ts')
  vm.runInNewContext(transformSync(fs.readFileSync(file, 'utf8'), {loader: 'ts', format: 'cjs'}).code, {module, exports: module.exports, document: {createElement: () => canvas}})
  for (const expected of fingerprints) {
    const actual = module.exports.generateLensDisplacementMap(...expected.input)
    const label = expected.input.join(':')
    assert.equal(crypto.createHash('sha256').update(pixels.at(-1)).digest('hex'), expected.sha256, label + ' pixels')
    assert.equal(actual.maxScale, expected.maxScale, label + ' strength')
    assert.equal(actual.width, expected.width); assert.equal(actual.height, expected.height)
  }
})

test('the lightweight notification entry excludes the main application, routes, chat and AI pages', () => {
  const result = buildSync({entryPoints: [path.resolve(__dirname, '../src/notification.tsx')], bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true, loader: {'.scss': 'empty'}, define: {'import.meta.env.BASE_URL': '"./"'}})
  const inputs = Object.keys(result.metafile.inputs).map(file => file.replaceAll('\\', '/'))
  assert.ok(inputs.some(file => file.endsWith('/pages/NotificationWindow.tsx')))
  assert.ok(inputs.some(file => file.endsWith('/components/LiquidGlass/index.tsx')))
  assert.ok(!inputs.some(file => /(?:src\/App\.tsx|react-router|pages\/ChatPage|pages\/agent\/|components\/Sidebar)/.test(file)))
})
