const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),Module=require('node:module'),{DatabaseSync}=require('node:sqlite'),{buildSync}=require('esbuild')
function load(name){const file=path.join(__dirname,'../electron/services',name+'.ts'),m=new Module(file,module);m.filename=file;m.paths=module.paths;m._compile(buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',packages:'external',write:false}).outputFiles[0].text,file);return m.exports}
const {parseGroupMemberBuffer,readSnapshotGroups}=load('snapshotGroups')
const v=n=>{let x=BigInt(n),a=[];do{let b=Number(x&127n);x>>=7n;a.push(b|(x?128:0))}while(x);return Buffer.from(a)}
const field=(n,data)=>Buffer.concat([v(n*8+2),v(data.length),data])
const member=(id,nick='')=>field(1,Buffer.concat([field(1,Buffer.from(id)),field(2,Buffer.from(nick))]))
const blob=Buffer.concat([member('friend','群内🙂'),member('accountId_self','本人'),member('left','已退出')])
function database(normalized=true){const db=new DatabaseSync(':memory:');db.exec('CREATE TABLE chat_room(id INTEGER,username TEXT,owner TEXT,ext_buffer BLOB);CREATE TABLE contact(id INTEGER,username TEXT,big_head_url TEXT,small_head_url TEXT)');db.prepare('INSERT INTO chat_room VALUES(?,?,?,?)').run(3,'room@chatroom','friend',blob);if(normalized)db.exec("INSERT INTO contact VALUES(1,'friend','','https://example.invalid/avatar'),(2,'accountId_self','','');CREATE TABLE chatroom_member(room_id INTEGER,member_id INTEGER);INSERT INTO chatroom_member VALUES(3,1),(3,2),(3,2)");return db}
test('member relations define exact current membership, deduplicate and exclude departed members',()=>{const db=database();try{const room=readSnapshotGroups(db).get('room@chatroom');assert.deepEqual(room.members.map(m=>m.username),['friend','accountId_self']);assert.equal(room.members[0].isOwner,true);assert.equal(room.members[0].groupNickname,'群内🙂');assert.equal(room.members[0].avatarUrl,'https://example.invalid/avatar')}finally{db.close()}})
test('protobuf-only rooms retain unknown contacts and decode multi-byte names',()=>{const db=database(false);try{const room=readSnapshotGroups(db).get('room@chatroom');assert.equal(room.members.length,3);assert.equal(room.members[0].groupNickname,'群内🙂');assert.equal(room.members[2].username,'left')}finally{db.close()}})
test('malformed protobuf never becomes a fabricated empty member list',()=>{const db=database(false);try{db.exec("UPDATE chat_room SET ext_buffer=X'0AFF'");const room=readSnapshotGroups(db).get('room@chatroom');assert.ok(room.error);assert.deepEqual(room.members,[])}finally{db.close()}})
test('valid member relations still work when optional nickname buffer is malformed',()=>{const db=database();try{db.exec("UPDATE chat_room SET ext_buffer=X'0AFF'");const room=readSnapshotGroups(db).get('room@chatroom');assert.equal(room.members.length,2);assert.equal(room.error,undefined)}finally{db.close()}})
test('bounded protobuf parser rejects truncation and accepts unknown 64-bit fields',()=>{for(const value of [Buffer.from([10,255]),Buffer.from([10,5,10,1]),Buffer.alloc(16*1024*1024+1),Buffer.from([0])])assert.throws(()=>parseGroupMemberBuffer(value));assert.equal(parseGroupMemberBuffer(Buffer.concat([blob,v(3*8),v(2n**64n-1n)])).length,3);assert.equal(parseGroupMemberBuffer(Buffer.concat([member('friend',''),member('friend','别名')])).length,1)})
test('separate rooms never leak another rooms members',()=>{const db=database();try{db.exec("INSERT INTO chat_room VALUES(4,'other@chatroom','other',NULL);INSERT INTO contact VALUES(4,'other','','');INSERT INTO chatroom_member VALUES(4,4)");const groups=readSnapshotGroups(db);assert.deepEqual(groups.get('other@chatroom').members.map(m=>m.username),['other']);assert.equal(groups.get('room@chatroom').members.length,2)}finally{db.close()}})

test('an empty current relation table does not resurrect former members from the nickname buffer', () => {
 const db = database()
 try {
  db.exec('DELETE FROM chatroom_member')
  const room = readSnapshotGroups(db).get('room@chatroom')
  assert.deepEqual(room.members, [])
  assert.match(room.error, /尚未保存/)
 } finally { db.close() }
})

test('a missing contact does not silently turn a partial relationship set into a verified count', () => {
 const db = database()
 try {
  db.exec('DELETE FROM contact WHERE id=2')
  const room = readSnapshotGroups(db).get('room@chatroom')
  assert.deepEqual(room.members.map(member => member.username), ['friend'])
  assert.match(room.error, /不完整/)
 } finally { db.close() }
})

test('worker fallback supports counts, lists, nicknames and live snapshot invalidation',async()=>{
 const {createResilientWcdbCore}=load('resilientWcdbCore'),{ProtectionDatabase}=load('protectionDatabase'),core=createResilientWcdbCore()
 const fixtures=path.join(__dirname,'fixtures/sqlcipher'),key=JSON.parse(fs.readFileSync(path.join(fixtures,'manifest.json'))).key,resources=path.resolve(__dirname,'../resources'),root=fs.mkdtempSync(path.join(os.tmpdir(),'ooo-groups-')),account=path.join(root,'accountId_self_1234')
 fs.cpSync(path.join(fixtures,'accountId_self_1234'),account,{recursive:true})
 const write=fn=>{const db=new ProtectionDatabase(resources,path.join(account,'db_storage/contact/contact.db'),key,true);try{fn(db)}finally{db.close()}}
 try{
  write(db=>db.exec(`ALTER TABLE contact ADD COLUMN id INTEGER;UPDATE contact SET id=CASE username WHEN 'friend' THEN 1 ELSE 2 END;CREATE TABLE chat_room(id INTEGER,username TEXT,owner TEXT,ext_buffer BLOB);INSERT INTO chat_room VALUES(3,'room@chatroom','friend',X'${blob.toString('hex')}');CREATE TABLE chatroom_member(room_id INTEGER,member_id INTEGER);INSERT INTO chatroom_member VALUES(3,1),(3,2)`))
  core.setPaths(resources,path.join(root,'profile'));assert.equal(await core.open(account,key),true,core.getLastInitError())
  assert.deepEqual((await core.getGroupMembers('room@chatroom')).members.map(m=>m.username),['friend','accountId_self'])
  assert.equal((await core.getGroupMemberCount('room@chatroom')).count,2)
  assert.deepEqual({...((await core.getGroupMemberCounts(['room@chatroom',"' OR 1=1--"])).map)},{'room@chatroom':2})
  assert.equal((await core.getGroupMembers("' OR 1=1--")).success,false)
  assert.equal((await core.getGroupNicknames('room@chatroom')).nicknames.friend,'群内🙂')
  assert.equal((await core.getChatRoomExtBuffer('room@chatroom')).extBuffer,blob.toString('base64'))
  write(db=>db.exec('DELETE FROM chatroom_member WHERE member_id=2'))
  assert.equal((await core.getGroupMemberCount('room@chatroom')).count,1,'WAL/source changes must invalidate the group cache')
  assert.equal((await core.getGroupMembers('room@chatroom')).members.some(m=>m.username==='accountId_self'),false)
  write(db=>db.exec('DELETE FROM chatroom_member'))
  assert.equal((await core.getGroupMemberCount('room@chatroom')).success,false)
  assert.equal(Object.hasOwn((await core.getGroupMemberCounts(['room@chatroom'])).map,'room@chatroom'),false)
  assert.equal((await core.getContactsCompact(["' OR 1=1--"])).contacts.length,0)
 }finally{core.close();fs.rmSync(root,{recursive:true,force:true})}
})
