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
  let hasOfficialEntry = false, hasFoldEntry = false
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
      folded.push(row)
      if (!placeholder) {
        if (!latestFolded || sessionActivityTime(row) > sessionActivityTime(latestFolded)) latestFolded = row
        foldedUnreadCount += row.unreadCount || 0
        continue
      }
    }
    if (official) continue
    if (placeholder) hasFoldEntry = true
    if (row.username === OFFICIAL_ACCOUNTS_VIRTUAL_ID) hasOfficialEntry = true
    visible.push(row)
  }

  if (!hasOfficialEntry) {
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
  if (latestFolded && !hasFoldEntry) {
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

export function filterSessionRows(rows: ChatSession[], keyword: string, folded = false): ChatSession[] {
  const query = keyword.trim().toLowerCase()
  if (!query) return rows
  const matches: ChatSession[] = []
  for (const row of rows) {
    const name = row.displayName?.toLowerCase().includes(query)
    const account = row.username.toLowerCase().includes(query)
    const alias = row.alias?.toLowerCase().includes(query)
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
