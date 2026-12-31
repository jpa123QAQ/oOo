import type { ChatSession } from '../types/models'
import { compareChatSessions, sessionActivityTime } from '../../shared/chatSessionOrder'
import { displayNameOrFallback } from './displayName'

export const OFFICIAL_ACCOUNTS_VIRTUAL_ID = 'official_accounts_virtual'

// Rebuild only when the underlying session collection changes. Keep the raw
// rows unmodified and exclude virtual rows from contact lookups.
export function buildSessionIndex(sessions: ChatSession[]) {
  const visible: ChatSession[] = []
  const folded: ChatSession[] = []
  const sessionLookupMap = new Map<string, ChatSession>()
  if (!Array.isArray(sessions)) return { visible, folded, sessionLookupMap }

  let latestOfficial: ChatSession | undefined, latestFolded: ChatSession | undefined
  let officialLatestTime = 0, officialUnreadCount = 0, foldedUnreadCount = 0
  let officialIndex = -1, foldIndex = -1
  for (const row of sessions) {
    const id = row.username.trim()
    if (id) sessionLookupMap.set(id, row)
    const official = row.username.startsWith('gh_')
    const placeholder = row.username.toLowerCase().includes('placeholder_foldgroup')
    if (official) {
      const time = sessionActivityTime(row)
      if (!latestOfficial || time > officialLatestTime) {
        latestOfficial = row
        officialLatestTime = time
      }
      officialUnreadCount += row.unreadCount || 0
    }
    if (row.isFolded) {
      if (!placeholder) {
        folded.push(row)
        if (!latestFolded || sessionActivityTime(row) > sessionActivityTime(latestFolded)) latestFolded = row
        foldedUnreadCount += row.unreadCount || 0
        continue
      }
    }
    if (official) continue
    if (placeholder) foldIndex = visible.length
    if (row.username === OFFICIAL_ACCOUNTS_VIRTUAL_ID) officialIndex = visible.length
    visible.push(row)
  }

  // Some archives contain an old synthetic entry as well as the member rows.
  // Keep its identity and pinned status, but use current member totals. If no
  // members were loaded leave the provided entry untouched.
  const updateEntry = (index:number, latest:ChatSession, unreadCount:number) => {
    const entry = visible[index]
    const newer = sessionActivityTime(latest) > sessionActivityTime(entry)
    visible[index] = {
      ...entry, unreadCount,
      ...(newer ? {
        lastTimestamp:sessionActivityTime(latest),
        sortTimestamp:latest.sortTimestamp || latest.lastTimestamp,
        summary:displayNameOrFallback(latest.username,latest.displayName) + ': ' + (latest.summary || '暂无消息')
      } : {})
    }
  }
  if (officialIndex>=0 && latestOfficial) updateEntry(officialIndex,latestOfficial,officialUnreadCount)
  if (foldIndex>=0 && latestFolded) updateEntry(foldIndex,latestFolded,foldedUnreadCount)

  if (officialIndex < 0) {
    const bizEntry: ChatSession = {
      username: OFFICIAL_ACCOUNTS_VIRTUAL_ID,
      displayName: '公众号',
      summary: latestOfficial
        ? `${displayNameOrFallback(latestOfficial.username, latestOfficial.displayName)}: ${latestOfficial.summary || '查看公众号历史消息'}`
        : '查看公众号历史消息',
      type: 0,
      sortTimestamp: officialLatestTime,
      lastTimestamp: officialLatestTime,
      lastMsgType: latestOfficial?.lastMsgType || 0,
      unreadCount: officialUnreadCount,
      isMuted: false,
      isFolded: false
    }
    visible.push(bizEntry)
  }
  if (latestFolded && foldIndex < 0) {
    const foldEntry: ChatSession = {
      username: 'placeholder_foldgroup',
      displayName: '折叠的聊天',
      summary: `${displayNameOrFallback(latestFolded.username, latestFolded.displayName)}: ${latestFolded.summary}`,
      type: 0,
      sortTimestamp: latestFolded.sortTimestamp || latestFolded.lastTimestamp,
      lastTimestamp: latestFolded.lastTimestamp || latestFolded.sortTimestamp,
      lastMsgType: 0,
      unreadCount: foldedUnreadCount,
      isMuted: false,
      isFolded: false
    }

    visible.push(foldEntry)
  }
  visible.sort(compareChatSessions)
  return { visible, folded, sessionLookupMap }
}

// Session rows are reused by reconcileLiveSessions. Do not retain contacts
// once their session objects leave the store, or cache full message previews.
type SearchKey = Pick<ChatSession,'displayName'|'username'|'alias'> & {
  name:string; account:string; handle:string
}
const searchKeys = new WeakMap<ChatSession,SearchKey>()
function keyFor(row:ChatSession) {
  const key = searchKeys.get(row)
  if (key && key.username === row.username && key.displayName === row.displayName && key.alias === row.alias) return key
  const next = {
    username:row.username, displayName:row.displayName, alias:row.alias,
    name:(row.displayName || '').toLowerCase(),
    account:row.username.toLowerCase(), handle:(row.alias || '').toLowerCase()
  }
  searchKeys.set(row,next)
  return next
}

// Only literal string matches. The excerpt boundaries must never introduce
// extra matches (notably when searching for a dot or a bracket).
export function sessionExcerpt(text:string, keyword:string, compact:boolean) {
  const query = keyword.trim()
  const plain = {prefix:'',suffix:'',parts:[text]}
  if (!query || query.length > text.length || query.length > 4096) return plain
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const pattern = new RegExp('(' + escaped + ')','giu')
  const hit = pattern.exec(text)
  if (!hit) return plain
  let start = 0, end = text.length
  if (compact && (hit.index > 5 || text.length > 25)) {
    start = Math.max(0,hit.index-8)
    end = Math.min(text.length,pattern.lastIndex+15)
  } else if (!compact && text.length>50 && hit.index>20) {
    start = hit.index-15
  }
  // Avoid splitting an emoji between its two UTF-16 code units.
  if (start && /[\uDC00-\uDFFF]/.test(text[start])) start--
  if (end < text.length && /[\uDC00-\uDFFF]/.test(text[end])) end++
  return {prefix:start?'…':'',suffix:end<text.length?'…':'',parts:text.slice(start,end).split(pattern)}
}

export function filterSessionRows(rows: ChatSession[], keyword: string, folded = false): ChatSession[] {
  const query = keyword.trim().toLowerCase()
  if (!query) return rows
  const matches: ChatSession[] = []
  for (const row of rows) {
    const key = keyFor(row)
    const name = key.name.includes(query) ||
      (row.username === OFFICIAL_ACCOUNTS_VIRTUAL_ID && '公众号 订阅号/服务号'.includes(query)) ||
      (key.account.includes('placeholder_foldgroup') && '折叠的聊天'.includes(query))
    const account = key.account.includes(query)
    const alias = key.handle.includes(query)
    const summary = folded && row.summary?.toLowerCase().includes(query)
    if (!name && !account && !alias && !summary) continue

    let matchedField: ChatSession['matchedField']
    if (!summary) {
      if (account && !name && !alias) matchedField = 'accountId'
      else if (alias && !name && !account) matchedField = 'alias'
      else if (!folded && name && !account && !alias) matchedField = 'name'
    }
    matches.push({ ...row, matchedField })
  }
  return matches
}
