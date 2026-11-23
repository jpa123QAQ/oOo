import type { DatabaseSync } from 'node:sqlite'

type Member = { username: string; originalName: string; groupNickname?: string; isOwner: boolean; avatarUrl?: string }
type MemberContact = Pick<Member, 'username' | 'avatarUrl'>
export type SnapshotGroup = { members: Member[]; extBuffer?: string; error?: string }
const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"'
const utf8 = new TextDecoder('utf-8', { fatal: true })
const missingRoster = '本地尚未保存该群成员资料，请在微信中查看该群后刷新'

/** Read member records from chat_room.ext_buffer. Skip unknown wire fields. */
export function parseGroupMemberBuffer(input: Uint8Array): Array<{ username: string; groupNickname?: string }> {
  const data = Buffer.from(input)
  if (data.length > 16 * 1024 * 1024) throw Error('群资料过大，未解析')
  function fields(buffer: Buffer): Map<number, Buffer[]> {
    let offset = 0, count = 0
    const result = new Map<number, Buffer[]>()
    function varint(allowLarge = false): number {
      let value = 0n
      for (let i = 0; i < 10; i++) {
        if (offset >= buffer.length) throw Error('群资料编码不完整')
        const byte = buffer[offset++]
        if (i === 9 && byte > 1) throw Error('群资料编码超出范围')
        value |= BigInt(byte & 127) << BigInt(i * 7)
        if (!(byte & 128)) {
          if (value > BigInt(Number.MAX_SAFE_INTEGER)) { if (allowLarge) return 0; throw Error('群资料编码超出范围') }
          return Number(value)
        }
      }
      throw Error('群资料编码无效')
    }
    while (offset < buffer.length) {
      if (++count > 100000) throw Error('群资料字段过多')
      const key = varint(), field = Math.floor(key / 8), wire = key % 8
      if (!field || field > 0x1fffffff) throw Error('群资料字段无效')
      if (wire === 0) { varint(true); continue }
      const length = wire === 2 ? varint() : wire === 1 ? 8 : wire === 5 ? 4 : -1
      if (length < 0 || length > buffer.length - offset) throw Error('群资料编码不完整')
      if (wire === 2) {
        const values = result.get(field) || []
        values.push(buffer.subarray(offset, offset + length)); result.set(field, values)
      }
      offset += length
    }
    return result
  }
  const members = new Map<string, { username: string; groupNickname?: string }>()
  for (const record of fields(data).get(1) || []) {
    const values = fields(record), names = values.get(1)
    if (!names || names.length !== 1) continue
    const username = utf8.decode(names[0])
    if (!/^[^\s\x00-\x1f\x7f]{1,256}$/.test(username) || username.endsWith('@chatroom')) continue
    const nicknames = values.get(2)
    const nickname = nicknames?.length === 1 ? utf8.decode(nicknames[0]).trim() : ''
    const previous = members.get(username)
    if (!previous) members.set(username, { username, ...(nickname ? { groupNickname: nickname } : {}) })
    else if (nickname && !previous.groupNickname) previous.groupNickname = nickname
  }
  return [...members.values()]
}

/** All queries use a single authenticated snapshot connection. */
export function readSnapshotGroups(db: DatabaseSync): Map<string, SnapshotGroup> {
  const query = (sql: string) => { const statement = db.prepare(sql); statement.setReadBigInts(true); return statement.all() }
  const tables = new Map(query("SELECT name FROM sqlite_master WHERE type='table'").map(row => [String(row.name).toLowerCase(), String(row.name)]))
  const roomTable = tables.get('chat_room')
  if (!roomTable) throw Error('本地数据库尚无群资料，请先在微信中查看群成员后刷新')
  const columns = (table: string) => new Set(query(`PRAGMA table_info(${quote(table)})`).map(row => String(row.name)))
  const roomColumns = columns(roomTable)
  if (!roomColumns.has('username')) throw Error('当前群资料表结构尚未适配')
  const optional = (column: string) => roomColumns.has(column) ? quote(column) : `NULL AS ${quote(column)}`
  const rooms = query(`SELECT username,${optional('owner')},${optional('ext_buffer')} FROM ${quote(roomTable)}`)
  const contactTable = tables.get('contact'), memberTable = tables.get('chatroom_member')
  const normalized = new Map<string, Map<string, MemberContact>>()
  const incomplete = new Set<string>()
  let hasMemberRelations = false
  if (contactTable && memberTable && roomColumns.has('id')) {
    const memberColumns = columns(memberTable), contactColumns = columns(contactTable)
    if (memberColumns.has('room_id') && memberColumns.has('member_id') && contactColumns.has('id') && contactColumns.has('username')) {
      hasMemberRelations = true
      // The relation table defines membership. Contacts only supply names and
      // avatars; being a contact or past message sender does not make a member.
      const avatar = ['big_head_url', 'small_head_url', 'avatar_url'].filter(name => contactColumns.has(name))
      const avatarSql = avatar.length ? 'COALESCE(' + avatar.map(name => `NULLIF(c.${quote(name)},'')`).concat("''").join(',') + ')' : "''"
      for (const row of query(`SELECT r.username AS room,c.username AS username,${avatarSql} AS avatar FROM ${quote(memberTable)} m JOIN ${quote(roomTable)} r ON r.id=m.room_id LEFT JOIN ${quote(contactTable)} c ON c.id=m.member_id`)) {
        const room = String(row.room)
        if (typeof row.username !== 'string' || !row.username.trim()) {
          incomplete.add(room)
          continue
        }
        let members = normalized.get(room)
        if (!members) { members = new Map(); normalized.set(room, members) }
        members.set(row.username, { username: row.username, avatarUrl: String(row.avatar || '') || undefined })
      }
    }
  }
  const result = new Map<string, SnapshotGroup>()
  for (const room of rooms) {
    const username = String(room.username || '')
    if (!username.endsWith('@chatroom')) continue
    const buffer = room.ext_buffer instanceof Uint8Array && room.ext_buffer.byteLength <= 16 * 1024 * 1024
      ? Buffer.from(room.ext_buffer) : undefined
    let parsed: ReturnType<typeof parseGroupMemberBuffer> = []
    try { if (buffer?.length) parsed = parseGroupMemberBuffer(buffer) } catch { /* Nicknames are optional when relations are available. */ }
    // A room missing from the newer relation table may be unloaded or left.
    // The old buffer can still list departed members, so only use it for
    // membership when the database has no compatible relation table.
    const members = hasMemberRelations ? [...(normalized.get(username)?.values() || [])] : parsed
    const nicknames = new Map(parsed.map(member => [member.username, member.groupNickname]))
    const error = incomplete.has(username)
      ? '本地群成员资料不完整，请在微信中查看该群后刷新'
      : members.length ? undefined : missingRoster
    result.set(username, {
      members: members.map(member => ({ ...member, originalName: member.username,
        groupNickname: nicknames.get(member.username), isOwner: member.username === room.owner })),
      extBuffer: buffer?.toString('base64'),
      error
    })
  }
  return result
}
