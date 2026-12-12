import type { Message } from '../types/models'

function sameLiveValue(a:unknown,b:unknown,depth=0):boolean {
  if(Object.is(a,b))return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||depth>=5)return false
  if(Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a),next=Object.keys(b)
  if(keys.length!==next.length||keys.length>128)return false
  return keys.every(key=>Object.prototype.hasOwnProperty.call(b,key)&&sameLiveValue((a as Record<string,unknown>)[key],(b as Record<string,unknown>)[key],depth+1))
}

export function liveMessageIdentity(message: Message): string {
  if (message._db_path && message.localId > 0) return `${message._db_path}:${message._table_name || ''}:${message.localId}`
  return message.messageKey || `fallback:${message.serverIdRaw || message.serverId}:${message.createTime}:${message.localId}:${message.senderUsername || ''}`
}

function compareTimeline(a: Message, b: Message): number {
  return a.createTime - b.createTime || a.sortSeq - b.sortSeq || a.localId - b.localId
}

/** Only a time edit should move a row. Keep its UI key even when the parser generates a new one. */
export function applySavedMessageEdit(
  current: Message[], original: Message, parsed: Message | undefined, content: string, createTime: number
): Message[] {
  const identity = liveMessageIdentity(original)
  const index = current.findIndex(row => liveMessageIdentity(row) === identity)
  if (index < 0) return current
  const row = current[index]
  const result = current.slice()
  // Replace parser metadata as a unit so stale quotes and attachments disappear.
  result[index] = parsed
    ? { ...parsed, messageKey: row.messageKey || parsed.messageKey,
        _db_path: row._db_path ?? parsed._db_path, _table_name: row._table_name ?? parsed._table_name }
    : { ...row, content, rawContent: content, parsedContent: content, createTime }
  return result[index].createTime === row.createTime ? result : result.sort(compareTimeline)
}

export function liveTailContainsAnchor(tail: Message[], anchor: Message): boolean {
  const identity=liveMessageIdentity(anchor)
  return tail.some(message=>liveMessageIdentity(message)===identity)
}

/** Update existing messages too: a recall/edit can leave count and timestamp unchanged. */
export function reconcileLiveMessages(current: Message[], incoming: Message[], includeNew = true): Message[] {
  if (current === incoming || incoming.length === 0) return current
  const indexes = new Map<string, number>()
  for (let index = 0; index < current.length; index++) indexes.set(liveMessageIdentity(current[index]), index)
  let result = current
  const writable = () => { if (result === current) result = current.slice(); return result }
  for (const message of incoming) {
    const identity = liveMessageIdentity(message), index = indexes.get(identity)
    if (index === undefined) {
      if (includeNew) { indexes.set(identity, result.length); writable().push(message) }
      continue
    }
    const original = result[index]
    const contentChanged = ('rawContent' in message && message.rawContent !== original.rawContent) || ('content' in message && message.content !== original.content)
    // Compare the incoming fields before creating a merged object. Unchanged
    // IPC rows need no spread, union set or replacement array.
    let changed = Object.keys(message).some(key => key !== 'messageKey' && !sameLiveValue(original[key as keyof Message], message[key as keyof Message]))
    if (!changed && contentChanged) {
      changed = Object.keys(original).some(key => key !== 'messageKey' && !Object.prototype.hasOwnProperty.call(message, key) && original[key as keyof Message] !== undefined)
    }
    if (changed) writable()[index] = { ...(contentChanged ? {} : original), ...message, messageKey: original.messageKey || message.messageKey } as Message
  }
  if (result === current) return current
  return result.sort(compareTimeline)
}
