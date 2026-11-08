import { snapshotMessageText } from './snapshotMessageContent'

export type FootprintOptions = { beginTimestamp?: number; endTimestamp?: number; myAccountId?: string; privateSessionIds?: string[]; groupSessionIds?: string[]; mentionLimit?: number; privateLimit?: number; mentionMode?: string }
type Row = Record<string, any>

/** Count only identified user messages; unknown senders and system events are not replies. */
export class SnapshotFootprint {
  private sessions: Row[] = []
  private segments: Row[] = []
  private mentions: Row[] = []
  private groups = new Map<string, Row>()
  private current?: Row
  private segment?: Row
  private index = 0
  constructor(private self: string) {}
  start(session: string) {
    this.commit()
    this.index = 0
    this.current = { session_id: session, incoming_count: 0, outgoing_count: 0, replied: false, first_incoming_ts: 0, first_reply_ts: 0, latest_ts: 0, anchor_local_id: 0, anchor_create_time: 0 }
  }
  private commitSegment() {
    if (!this.segment) return
    const item = this.segment
    item.message_count = item.incoming_count + item.outgoing_count
    item.duration_sec = Math.max(0, item.end_ts - item.start_ts)
    item.replied = item.first_reply_ts > 0
    this.segments.push(item)
    this.segment = undefined
  }
  private commit() {
    this.commitSegment()
    if (this.current && this.current.incoming_count + this.current.outgoing_count > 0) this.sessions.push(this.current)
    this.current = undefined
  }
  add(row: Row) {
    const time = Number(row.create_time), localId = Number(row.local_id)
    const type = Number(BigInt(row.local_type || 1) & 0xffffffffn)
    const sent = row.computed_is_send ?? row.is_send
    if (!Number.isSafeInteger(time) || time <= 0 || (sent !== 0 && sent !== 1) || type === 10000 || type === 10002) return
    const session = this.current!.session_id
    if (session.endsWith('@chatroom')) {
      if (sent || type !== 1) return
      const sources = [row.source, row.msg_source, row.message_source, row.packed_info_data].map(snapshotMessageText)
      const source = sources.find(value => this.addressesMe(value))
      if (!source) return
      this.mentions.push({ session_id: session, local_id: localId, create_time: time, sender_username: row.sender_username || '', message_content: snapshotMessageText(row.message_content) || snapshotMessageText(row.compress_content), source })
      const group = this.groups.get(session) || { session_id: session, count: 0, latest_ts: 0 }
      group.count++; group.latest_ts = Math.max(group.latest_ts, time); this.groups.set(session, group)
      return
    }
    if (!this.segment || time - this.segment.end_ts > 600) {
      this.commitSegment()
      this.segment = { session_id: session, segment_index: ++this.index, start_ts: time, end_ts: time, incoming_count: 0, outgoing_count: 0, first_incoming_ts: 0, first_reply_ts: 0, anchor_local_id: localId, anchor_create_time: time, latest_ts: time }
    }
    for (const stat of [this.current!, this.segment!]) {
      if (sent === 1) {
        stat.outgoing_count++
        if (stat.first_incoming_ts > 0 && time >= stat.first_incoming_ts && !stat.first_reply_ts) stat.first_reply_ts = time
      } else {
        stat.incoming_count++
        if (!stat.first_incoming_ts) stat.first_incoming_ts = time
      }
      stat.replied = stat.first_reply_ts > 0
      stat.latest_ts = time
    }
    this.current!.anchor_local_id = localId; this.current!.anchor_create_time = time
    this.segment!.end_ts = time
  }
  private addressesMe(source: string): boolean {
    if (!source || source.length > 16 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(source)) return false
    const text = source.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
    const lists: string[] = []
    for (const match of text.matchAll(/<atuserlist\b[^>]*>([\s\S]*?)<\/atuserlist>/gi)) lists.push(match[1].replace(/<!\[CDATA\[|\]\]>/g, ''))
    try { const value = JSON.parse(text).atuserlist; if (Array.isArray(value)) lists.push(...value.map(String)); else if (typeof value === 'string') lists.push(value) } catch { /* Source is usually XML embedded in a protobuf field. */ }
    return lists.some(list => list.split(/[,;\s]+/).some(id => id === this.self))
  }
  finish(options: FootprintOptions = {}, scannedDbs = 0, elapsed = 0) {
    this.commit()
    this.sessions.sort((a,b) => b.latest_ts-a.latest_ts || a.session_id.localeCompare(b.session_id))
    this.segments.sort((a,b) => b.start_ts-a.start_ts || a.session_id.localeCompare(b.session_id))
    this.mentions.sort((a,b) => b.create_time-a.create_time || b.local_id-a.local_id)
    const inbound = this.sessions.filter(s => s.incoming_count > 0).length
    const mentionLimit = options.mentionLimit || 0, privateLimit = options.privateLimit || 0
    const mentionTruncated = mentionLimit > 0 && this.mentions.length > mentionLimit, privateTruncated = privateLimit > 0 && this.sessions.length > privateLimit
    const selected = privateTruncated ? this.sessions.slice(0, privateLimit) : this.sessions
    const selectedIds = new Set(selected.map(s => s.session_id))
    return { summary: { private_inbound_people: inbound, private_replied_people: this.sessions.filter(s => s.replied).length, private_outbound_people: this.sessions.filter(s => s.outgoing_count > 0).length, private_reply_rate: inbound ? this.sessions.filter(s => s.replied).length / inbound : 0, mention_count: this.mentions.length, mention_group_count: this.groups.size }, private_sessions: selected, private_segments: this.segments.filter(s => selectedIds.has(s.session_id)), mentions: mentionTruncated ? this.mentions.slice(0, mentionLimit) : this.mentions, mention_groups: [...this.groups.values()].sort((a,b) => b.count-a.count || b.latest_ts-a.latest_ts), diagnostics: { truncated: mentionTruncated || privateTruncated, mention_truncated: mentionTruncated, private_truncated: privateTruncated, scanned_dbs: scannedDbs, elapsed_ms: elapsed } }
  }
}
