const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { DatabaseSync } = require('node:sqlite')
const { buildSync } = require('esbuild')
const filename = path.resolve(__dirname, '../electron/services/openDatabaseSnapshot.ts')
const compiled = buildSync({ entryPoints: [filename], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text
const moduleInstance = new Module(filename, module)
moduleInstance.filename = filename
moduleInstance.paths = module.paths
moduleInstance._compile(compiled, filename)
const { createOpenDatabaseSnapshot } = moduleInstance.exports
const fixtures = path.join(__dirname, 'fixtures/sqlcipher')
const manifest = JSON.parse(fs.readFileSync(path.join(fixtures, 'manifest.json'), 'utf8'))

function withTemporary(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-snapshot-'))
  try { return callback(directory) } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}
function count(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    return db.prepare('SELECT COUNT(*) AS count FROM samples').get().count
  } finally { db.close() }
}

for (const name of ['raw', 'derived']) {
  test(`independent SQLCipher fixture: ${name} key mode`, () => withTemporary(directory => {
    const output = path.join(directory, 'plain.db')
    const input = path.join(fixtures, name + '.db')
    const before = fs.readFileSync(input)
    createOpenDatabaseSnapshot(input, output, manifest.key)
    assert.equal(count(output), manifest.raw_count)
    assert.deepEqual(fs.readFileSync(input), before, 'source remains byte-for-byte unchanged')
  }))
}
test('committed encrypted WAL is included', () => withTemporary(directory => {
  const output = path.join(directory, 'plain.db')
  const result = createOpenDatabaseSnapshot(path.join(fixtures, 'wal.db'), output, manifest.key)
  assert.ok(result.walFrames > 0)
  assert.equal(count(output), manifest.wal_count)
}))
test('wrong key produces no plaintext or temporary remnants', () => withTemporary(directory => {
  assert.throws(() => createOpenDatabaseSnapshot(path.join(fixtures, 'raw.db'), path.join(directory, 'out.db'), 'ff'.repeat(32)), /校验不匹配/)
  assert.deepEqual(fs.readdirSync(directory), [])
}))
test('tampered authenticated page is rejected and partial output is removed', () => withTemporary(directory => {
  const input = path.join(directory, 'damaged.db')
  const bytes = fs.readFileSync(path.join(fixtures, 'raw.db'))
  bytes[4096 + 32] ^= 1
  fs.writeFileSync(input, bytes)
  assert.throws(() => createOpenDatabaseSnapshot(input, path.join(directory, 'out.db'), manifest.key), /完整性校验失败/)
  assert.deepEqual(fs.readdirSync(directory), ['damaged.db'])
}))
test('source cannot be the snapshot destination', () => withTemporary(directory => {
  const input = path.join(directory, 'source.db')
  fs.copyFileSync(path.join(fixtures, 'raw.db'), input)
  const before = fs.readFileSync(input)
  assert.throws(() => createOpenDatabaseSnapshot(input, input, manifest.key), /不能覆盖/)
  assert.deepEqual(fs.readFileSync(input), before)
}))
test('truncated database is rejected', () => withTemporary(directory => {
  const input = path.join(directory, 'partial.db')
  fs.writeFileSync(input, fs.readFileSync(path.join(fixtures, 'raw.db')).subarray(0, 5000))
  assert.throws(() => createOpenDatabaseSnapshot(input, path.join(directory, 'out.db'), manifest.key), /完整的/)
  assert.equal(fs.existsSync(path.join(directory, 'out.db')), false)
}))
test('invalid key does not echo the supplied value', () => withTemporary(directory => {
  const invalid = 'private-secret-that-must-not-leak'
  assert.throws(() => createOpenDatabaseSnapshot(path.join(fixtures, 'raw.db'), path.join(directory, 'out.db'), invalid), error => !error.message.includes(invalid))
}))
test('WAL with invalid header is rejected', () => withTemporary(directory => {
  const input = path.join(directory, 'source.db')
  fs.copyFileSync(path.join(fixtures, 'raw.db'), input)
  fs.writeFileSync(input + '-wal', Buffer.alloc(32))
  assert.throws(() => createOpenDatabaseSnapshot(input, path.join(directory, 'out.db'), manifest.key), /WAL/)
  assert.equal(fs.existsSync(path.join(directory, 'out.db')), false)
}))
