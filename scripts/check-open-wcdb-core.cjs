const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const Module = require('node:module')
const { buildSync } = require('esbuild')
const filename = path.resolve(__dirname, '../electron/services/openWcdbCore.ts')
const compiled = buildSync({ entryPoints: [filename], bundle: true, platform: 'node', format: 'cjs', write: false }).outputFiles[0].text
const moduleInstance = new Module(filename, module)
moduleInstance.filename = filename
moduleInstance.paths = module.paths
moduleInstance._compile(compiled, filename)
const { OpenWcdbCore } = moduleInstance.exports
const fixtures = path.join(__dirname, 'fixtures/sqlcipher')
const account = path.join(fixtures, 'accountId_self_1234')
const manifest = JSON.parse(fs.readFileSync(path.join(fixtures, 'manifest.json'), 'utf8'))
function sourceHashes() {
  return fs.readdirSync(path.join(account, 'db_storage'), { recursive: true }).filter(name => /\.db$/.test(name)).map(name => [name, crypto.createHash('sha256').update(fs.readFileSync(path.join(account, 'db_storage', name))).digest('hex')])
}
async function connected(callback) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-open-core-'))
  const core = new OpenWcdbCore()
  const before = sourceHashes()
  try {
    core.setPaths('', directory)
    assert.equal(await core.open(account, manifest.key), true, core.getLastInitError())
    return await callback(core, directory)
  } finally {
    core.close()
    assert.deepEqual(sourceHashes(), before, 'real source files must remain unchanged, including edit/delete/insert tests')
    fs.rmSync(directory, { recursive: true, force: true })
  }
}

test('sessions, contacts and messages work without the guarded DLL', () => connected(async core => {
  assert.equal((await core.getSessions()).sessions.length, 2)
  assert.equal((await core.getContact('friend')).contact.remark, '演示备注')
  assert.equal((await core.getMessageCount('friend')).count, 3)
  const messages = (await core.getMessages('friend', 10, 0)).messages
  assert.deepEqual(messages.map(row => row.local_id), [3, 2, 1])
  assert.equal(messages[2].server_id, '9007199254740999')
}))

test('self and incoming messages without is_send resolve through each shard sender map', () => connected(async core => {
  const messages = (await core.getMessages('friend', 10, 0)).messages
  assert.deepEqual(messages.map(row => [row.local_id, row.sender_username, row.computed_is_send]), [
    [3, 'friend', 0], [2, 'accountId_self', 1], [1, 'friend', 0]
  ])
  assert.equal(messages[1].is_send, undefined, 'fixture must exercise the real schema without a direction column')
}))

test('cursor, incremental reads, lookup, search and type-filtered reads retain self identity', () => connected(async core => {
  const { cursor } = await core.openMessageCursor('friend', 2, true)
  const rows = [...(await core.fetchMessageBatch(cursor)).rows, ...(await core.fetchMessageBatch(cursor)).rows]
  await core.closeMessageCursor(cursor)
  const sources = [rows, (await core.getNewMessages('friend', 100, 10)).messages, [(await core.getMessageById('friend', 2)).message], (await core.searchMessages('第二条', 'friend', 10)).messages, (await core.getMessagesByType('friend', 1, true)).rows]
  for (const source of sources) { const own = source.find(row => row.local_id === 2); assert.equal(own?.sender_username, 'accountId_self'); assert.equal(own?.computed_is_send, 1) }
}))

test('shards with colliding sender IDs and renamed Name2Id tables do not mix up self and peer', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'alpha-sender-shards-')), core = new OpenWcdbCore()
  try {
    core.setPaths('', directory)
    assert.equal(await core.open(path.join(__dirname, 'fixtures/sender-shards/accountId_self_1234'), manifest.key), true, core.getLastInitError())
    const rows = (await core.getMessages('friend', 10, 0)).messages
    assert.deepEqual(rows.filter(row => row.local_id <= 3).map(row => [row.local_id, row.sender_username, row.computed_is_send]), [[3, 'friend', 0], [2, 'accountId_self', 1], [1, 'friend', 0]])
    const unknown = rows.find(row => row.local_id === 4)
    assert.equal(unknown.sender_username, undefined); assert.equal(unknown.computed_is_send, undefined)
    const group = (await core.getMessages('group@chatroom', 10, 0)).messages
    assert.equal(group.find(row => row.local_id === 2).computed_is_send, 1)
    assert.equal(group.find(row => row.local_id === 3).computed_is_send, 0)
  } finally { core.close(); fs.rmSync(directory, { recursive: true, force: true }) }
})
test('contact classification and friend flags agree with explicit source fields', () => connected(async core => {
  assert.equal((await core.getContactTypeCounts()).counts.private, 1)
  assert.equal((await core.getContactFriendFlags(['friend','accountId_self'])).map.friend, true)
  assert.equal((await core.getContactFriendFlags(['friend','accountId_self'])).map.accountId_self, false)
}))
test('bound query parameters cannot broaden the query', () => connected(async core => {
  assert.equal((await core.execQuery('contact', null, 'SELECT * FROM contact WHERE username=?', ["friend' OR 1=1 --"])).rows.length, 0)
  assert.equal((await core.execQuery('contact', null, 'SELECT * FROM contact WHERE username=?', ['friend'])).rows.length, 1)
}))
test('SQL cannot write, attach outside databases or enable writable_schema', () => connected(async core => {
  for (const sql of ['DELETE FROM contact', "ATTACH DATABASE ':memory:' AS other", 'PRAGMA writable_schema=ON', "SELECT load_extension('untrusted.dll')"]) {
    await assert.rejects(core.execQuery('contact', null, sql))
  }
  assert.equal((await core.getContactsCompact()).contacts.length, 2)
}))
test('database path traversal is rejected', () => connected(async core => {
  await assert.rejects(core.execQuery('message', '../../outside.db', 'SELECT 1'), /不属于/)
}))
test('wrong key cannot reuse a prior plaintext cache', () => connected(async core => {
  core.close()
  assert.equal(await core.open(account, 'ff'.repeat(32)), false)
  assert.equal(core.isConnected(), false)
  assert.match(core.getLastInitError(), /校验不匹配/)
}))
test('cursor merges shards deterministically and includes equal timestamps', () => connected(async core => {
  const { cursor } = await core.openMessageCursor('friend', 2, true, 0, 0, 'journey')
  core.setMessageCursorProjection(cursor, 'full')
  const first = await core.fetchMessageBatch(cursor), second = await core.fetchMessageBatch(cursor)
  assert.deepEqual([...first.rows, ...second.rows].map(row => row.local_id), [1, 2, 3])
  assert.equal(first.hasMore, true); assert.equal(second.hasMore, false)
  await core.closeMessageCursor(cursor)
  await assert.rejects(core.fetchMessageBatch(cursor), /已关闭/)
  assert.equal((await core.getNewMessages('friend', 100, 10)).messages.length, 3)
}))
test('repeated editing restores the first original and persists across reopening', () => connected(async core => {
  await core.updateMessage('friend', 1, 100, '第一次修改')
  await core.updateMessage('friend', 1, 100, '第二次修改')
  core.close()
  assert.equal(await core.open(account, manifest.key), true)
  assert.equal((await core.getMessageById('friend', 1)).message.message_content, '第二次修改')
  await core.restoreMessage('friend', 1)
  assert.equal((await core.getMessageById('friend', 1)).message.message_content, '第一条')
}))

test('edited time and content survive live refresh, switching sessions and reopening the snapshot', () => connected(async core => {
  const initial = await core.getLiveMessages('friend', 50)
  await core.updateMessageFields('friend', 1, 100, {content:'新时间', createTime:200})
  const retimed = await core.getLiveMessages('friend', 50, initial.revision)
  assert.equal(retimed.messages[0].local_id, 1)
  await core.updateMessage('friend', 1, 200, '最后一次编辑')
  const other = (await core.getSessions()).sessions.find(row => row.username !== 'friend')
  await core.getMessages(other.username, 10, 0)
  const edited = await core.getLiveMessages('friend', 50, retimed.revision)
  assert.equal(edited.messages[0].message_content, '最后一次编辑')
  core.close()
  assert.equal(await core.open(account, manifest.key), true)
  const persisted = (await core.getLiveMessages('friend', 50)).messages
  assert.equal(persisted.filter(row => row.local_id === 1).length, 1)
  assert.equal(persisted[0].create_time, 200)
  assert.equal(persisted[0].message_content, '最后一次编辑')
}))

test('editing compressed content survives reload and restoring preserves its original bytes', () => connected(async core => {
  const {DatabaseSync}=require('node:sqlite'),{zstdCompressSync}=require('node:zlib');
  const meta=(await core.getMessageTables('friend')).tables[0],entry=core.entries.find(e=>e.source===meta.db_path);
  core.database(entry);entry.db?.close();entry.db=undefined;
  const original=zstdCompressSync(Buffer.from('原来的压缩内容')),db=new DatabaseSync(entry.cached);
  try {
    if(!db.prepare(`PRAGMA table_info("${meta.table_name}")`).all().some(c=>c.name==='compress_content'))db.exec(`ALTER TABLE "${meta.table_name}" ADD COLUMN compress_content BLOB`);
    db.prepare(`UPDATE "${meta.table_name}" SET compress_content=? WHERE local_id=1`).run(original);
  } finally {db.close()}
  await core.updateMessageFields('friend',1,100,{content:'修改后内容',createTime:200});
  let row=(await core.getMessageById('friend',1)).message;
  assert.equal(row.compress_content,null);assert.equal(row.message_content,'修改后内容');
  core.close();assert.equal(await core.open(account,manifest.key),true);
  row=(await core.getMessageById('friend',1)).message;assert.equal(row.compress_content,null);assert.equal(row.create_time,200);
  await core.restoreMessage('friend',1);
  row=(await core.getMessageById('friend',1)).message;assert.deepEqual(Buffer.from(row.compress_content),original);assert.equal(row.create_time,100);
}));
test('deleted rows can be restored from the journal', () => connected(async core => {
  await core.deleteMessage('friend', 2, 100)
  assert.equal((await core.getMessageCount('friend')).count, 2)
  await core.restoreMessage('friend', 2)
  assert.equal((await core.getMessageCount('friend')).count, 3)
}))
test('local text insertion identifies the account and explicitly reports no delivery', () => connected(async core => {
  const result = await core.insertTextMessage('friend', '本地测试', 0, 103)
  assert.equal(result.delivered, false)
  const message = (await core.getMessageById('friend', result.localId)).message
  assert.equal(message.real_sender_id, 1)
  assert.equal(message.local_type, 1)
  await core.restoreMessage('friend', result.localId)
  assert.equal((await core.getMessageCount('friend')).count, 3)
}))
test('private session ordering uses message times', () => connected(async core => {
  const result = await core.reorderSessionsByTime()
  assert.equal(result.scope, 'private-snapshot')
  assert.equal((await core.getSessions()).sessions[0].username, 'group@chatroom')
}))
test('edits are visible to new readers while an existing export keeps its original snapshot', () => connected(async (core, directory) => {
  const old = (await core.openMessageCursor('friend', 2, true)).cursor
  const editor = new OpenWcdbCore()
  editor.setPaths('', directory)
  try {
    assert.equal(await editor.open(account, manifest.key), true)
    assert.equal((await editor.updateMessage('friend', 1, 100, '修改后的文字')).success, true)
    const fresh = (await core.openMessageCursor('friend', 2, true)).cursor
    assert.equal((await core.fetchMessageBatch(old)).rows[0].message_content, '第一条')
    assert.equal((await core.fetchMessageBatch(fresh)).rows[0].message_content, '修改后的文字')
    await core.closeMessageCursor(fresh)
    await editor.deleteMessage('friend', 2, 100)
    assert.equal((await editor.getMessageCount('friend')).count, 2)
    await editor.restoreMessage('friend', 2)
    await editor.restoreMessage('friend', 1)
    assert.equal((await editor.getMessageCount('friend')).count, 3)
    assert.equal((await editor.getMessageById('friend', 1)).message.message_content, '第一条')
  } finally {
    editor.close()
    await core.closeMessageCursor(old)
  }
  assert.equal(core.cursorViews.size, 0)
}))

test('a concurrent export reads saved edits, stays stable during live edits and releases its files', () => connected(async (live, directory) => {
  await live.updateMessage('friend', 1, 100, '修改后导出')
  const exporter = new OpenWcdbCore(true)
  exporter.setPaths('', directory)
  try {
    assert.equal(await exporter.open(account, manifest.key), true, exporter.getLastInitError())
    const job = (await exporter.openMessageCursor('friend', 1, true)).cursor
    const analysis = (await live.openMessageCursor('friend', 1, true, 0, 0, 'timeline')).cursor
    try {
      await live.updateMessage('friend', 1, 100, '下一次修改')
      assert.equal((await exporter.fetchMessageBatch(job)).rows[0].message_content, '修改后导出')
      assert.equal((await live.fetchMessageBatch(analysis)).rows[0].message_content, '修改后导出')
      assert.equal((await live.getMessageById('friend', 1)).message.message_content, '下一次修改')
    } finally {
      await live.closeMessageCursor(analysis)
      await exporter.closeMessageCursor(job)
    }
  } finally { exporter.close() }
  assert.deepEqual(fs.readdirSync(directory).filter(name => name.startsWith('export-view-')), [])
  await live.restoreMessage('friend', 1)
  assert.equal((await live.getMessageById('friend', 1)).message.message_content, '第一条')
}))

test('analysis cursors filter and order millisecond timestamps across different shards', () => connected(async core => {
  const { DatabaseSync } = require('node:sqlite')
  const now = 1_783_000_000
  for (const { table_name, db_path } of (await core.getMessageTables('friend')).tables) {
    const entry = core.entries.find(item => item.source === db_path)
    core.database(entry)
    const writer = new DatabaseSync(entry.cached)
    try {
      writer.prepare(`UPDATE "${table_name}" SET create_time=CASE local_id WHEN 1 THEN ? WHEN 2 THEN ? ELSE ? END`)
        .run(now - 1, now * 1000 + 999, now + 1)
    } finally { writer.close() }
  }
  const range = await core.openMessageCursor('friend', 1, true, now, now + 1, 'timeline')
  try {
    assert.equal((await core.fetchMessageBatch(range.cursor)).rows[0].local_id, 2)
    assert.equal((await core.fetchMessageBatch(range.cursor)).rows[0].local_id, 3)
    assert.equal((await core.fetchMessageBatch(range.cursor)).hasMore, false)
  } finally { await core.closeMessageCursor(range.cursor) }
}))

test('snapshot sessions pick up WeChat pin flags from contacts', () => connected(async core => {
  const { DatabaseSync } = require('node:sqlite')
  const contacts = core.entries.find(item => path.basename(item.source) === 'contact.db')
  core.database(contacts)
  const writer = new DatabaseSync(contacts.cached)
  try {
    const setFlag = writer.prepare("UPDATE contact SET flag=? WHERE username='friend'")
    setFlag.run(2048 | 64)
    assert.equal((await core.getSessions()).sessions.find(row => row.username === 'friend').isPinned, true)
    setFlag.run(64)
    assert.equal((await core.getSessions()).sessions.find(row => row.username === 'friend').isPinned, false)
  } finally { writer.close() }
}))
test('empty profile name queries do not expose the entire contact list', () => connected(async core => {
  assert.deepEqual((await core.getDisplayNames([])).map, {})
  assert.deepEqual((await core.getAvatarUrls([])).map, {})
}))
test('time and raw XML editing preserve a recoverable original', () => connected(async core => {
  await core.updateMessageFields('friend', 1, 100, { content: '<msg><title>测试源码</title></msg>', createTime: 200 })
  const edited = (await core.getMessageById('friend', 1)).message
  assert.equal(edited.create_time, 200)
  assert.equal(edited.message_content, '<msg><title>测试源码</title></msg>')
  const history = await core.getMutationHistory()
  assert.equal(history.records.length, 1)
  assert.equal(history.records[0].sessionId, 'friend')
  await core.restoreMessage('friend', 1, history.records[0].dbPath)
  assert.equal((await core.getMessageById('friend', 1)).message.create_time, 100)
  assert.equal((await core.getMutationHistory()).records.length, 0)
}))
test('invalid mutation leaves message and history unchanged', () => connected(async core => {
  await assert.rejects(core.updateMessageFields('friend', 1, 100, { createTime: NaN }), /参数/)
  await assert.rejects(core.updateMessageFields('friend', 1, 100, { content: {} }), /格式/)
  assert.equal((await core.getMutationHistory()).records.length, 0)
  assert.equal((await core.getMessageById('friend', 1)).message.message_content, '第一条')
}))
test('unsigned 64-bit server identifiers retain exact lookup and restoration', () => connected(async core => {
  const table = (await core.getMessageTables('friend')).tables[0]
  // Modify only the private test snapshot through the trusted test harness.
  const { DatabaseSync } = require('node:sqlite')
  const cache = core.entries.find(entry => entry.source === table.db_path)
  cache.db?.close(); cache.db = undefined
  const writer = new DatabaseSync(cache.cached)
  writer.prepare(`UPDATE "${table.table_name}" SET server_id=? WHERE local_id=1`).run(-1n)
  writer.close()
  assert.equal((await core.getMessageById('friend', 1)).message.server_id, '18446744073709551615')
  assert.equal((await core.getMessageByServerId('friend', '18446744073709551615')).row.local_id, 1)
  await core.updateMessage('friend', 1, 100, '临时修改')
  await core.restoreMessage('friend', 1)
  assert.equal((await core.getMessageByServerId('friend', '18446744073709551615')).row.message_content, '第一条')
}))


test('global snapshot results carry their session and skip only confirmed misses',()=>connected(async core=>{
  const single=await core.searchMessages('第二条','friend',10)
  assert.ok(single.messages.length>0)
  assert.equal(single.emptySessionIds,undefined)
  const all=await core.searchMessages('第二条',null,1)
  assert.equal(all.messages[0].session_id,'friend')
  assert.equal(all.emptySessionIds.includes('friend'),false)
  const none=await core.searchMessages('synthetic-empty-rc47',null,10)
  assert.equal(none.messages.length,0)
  assert.deepEqual(none.emptySessionIds.sort(),['friend','group@chatroom'])
}))

test('bounded global hit list preserves page order, tied timestamps and off-page hits',async()=>{
  const core=new OpenWcdbCore()
  const sessions=Array.from({length:101},(_,i)=>({username:'room'+i}))
  core.getSessions=async()=>({sessions})
  core.messageCatalog=()=>new Map()
  core.messageTables=id=>id==='room1'?[]:['a','b'].map(name=>({entry:{source:name+id},name}))
  core.query=entry=>Array.from({length:6},(_,i)=>({local_id:6-i,create_time:100+(Number(entry.source.slice(5))%3)}))
  const all=[]
  for (const {username} of sessions) for (const table of core.messageTables(username)) {
    for (const row of core.query(table.entry)) all.push({...core.messageRow(row,table),session_id:username})
  }
  all.sort((a,b)=>core.compare(b,a))
  for(const offset of [0,1,12,29,1195,1230]){
    const result=await core.searchMessages('demo',null,11,offset)
    assert.deepEqual(result.emptySessionIds,['room1'])
    assert.deepEqual(result.messages,all.slice(offset,offset+11))
  }
})
