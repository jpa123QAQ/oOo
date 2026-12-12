import { useEffect, useRef } from 'react'
import { useAppStore } from '../stores/appStore'
import { useChatStore } from '../stores/chatStore'
import type { ChatSession } from '../types/models'
import { buildNewMessagesCursor } from '../pages/Chat/messageCursor'
import { pickDisplayName } from '../utils/displayName'
import { reconcileLiveMessages, liveTailContainsAnchor } from '../utils/liveMessages'
import { hasIncomingSessionActivity, hasSessionActivity } from '../utils/liveSessions'

const TAIL_SIZE = 240
const CHANGE_BATCH_MS = 45

export function GlobalSessionMonitor({ enabled, viewingChat }: { enabled: boolean; viewingChat: boolean }) {
  const dbConnected = useAppStore(state => state.isDbConnected)
  const chatConnected = useChatStore(state => state.isConnected)
  const databaseReady = dbConnected || chatConnected
  const viewingChatRef = useRef(viewingChat)
  viewingChatRef.current = viewingChat

  useEffect(() => {
    if (!enabled || !databaseReady) return
    const { chat, config, notification } = window.electronAPI
    let disposed = false, epoch = 0
    let baseline: Map<string, ChatSession> | undefined
    let revision: string | undefined
    let tailScope: string | undefined
    let tailTimer: ReturnType<typeof setTimeout> | undefined
    let sessionTimer: ReturnType<typeof setTimeout> | undefined
    let sendFollowup: ReturnType<typeof setTimeout> | undefined
    let readingTail = false, tailQueued = false
    let readingSessions = false, sessionsQueued = false
    const pendingNames = new Set<string>()
    let loadingNames = false

    const isCurrent = (account: number) => !disposed && account === epoch && !useAppStore.getState().isLocked

    const readTail = async () => {
      if (disposed) return
      if (readingTail) { tailQueued = true; return }
      const state = useChatStore.getState()
      const session = state.currentSessionId
      if (!viewingChatRef.current || document.visibilityState === 'hidden' || !state.isConnected ||
        !session || state.isLoadingMessages || !document.querySelector('.message-area')) return
      readingTail = true
      const account = epoch
      if (tailScope !== session) { tailScope = session; revision = undefined }
      try {
        const result = await chat.getLiveMessages(session, TAIL_SIZE, revision)
        if (!isCurrent(account) || result.unchanged || !result.success || !Array.isArray(result.messages)) return
        if (useChatStore.getState().currentSessionId !== session) return
        const anchor = state.messages[state.messages.length - 1]
        const inTail = Boolean(anchor && liveTailContainsAnchor(result.messages, anchor))
        const additions = anchor && !inTail && !state.hasMoreLater
          ? await chat.getNewMessages(session, Math.max(0, anchor.createTime - 1), TAIL_SIZE, buildNewMessagesCursor(anchor))
          : null
        const latest = useChatStore.getState()
        if (!isCurrent(account) || !latest.isConnected || latest.currentSessionId !== session || latest.isLoadingMessages) return

        // A local edit or history load committed while IPC was in flight. The
        // old tail can undo that edit, even if both windows have equal lengths.
        if (latest.messages !== state.messages) {
          revision = undefined
          tailQueued = true
          return
        }
        let merged = latest.messages
        if (additions?.success && Array.isArray(additions.messages)) {
          merged = reconcileLiveMessages(merged, additions.messages, !latest.hasMoreLater)
          if (additions.messages.length >= TAIL_SIZE) tailQueued = true
        }
        const caughtUp = !anchor || inTail || (additions?.success && (additions.messages?.length || 0) < TAIL_SIZE)
        merged = reconcileLiveMessages(merged, result.messages, Boolean(caughtUp) && !latest.hasMoreLater)
        if (merged !== latest.messages) latest.setMessages(merged)
        // A failed backlog query must not cache the revision and lose that gap.
        if (!additions || (additions.success && (additions.messages?.length || 0) < TAIL_SIZE)) revision = result.revision
      } catch { /* The next change or periodic check retries the read. */ }
      finally {
        readingTail = false
        if (tailQueued) { tailQueued = false; scheduleTail() }
      }
    }

    const scheduleTail = (delay = CHANGE_BATCH_MS) => {
      if (disposed || !viewingChatRef.current || document.visibilityState === 'hidden') return
      if (tailTimer && delay > 0) return
      clearTimeout(tailTimer)
      tailTimer = setTimeout(() => { tailTimer = undefined; void readTail() }, delay)
    }

    const enrichNames = async () => {
      if (loadingNames || disposed || pendingNames.size === 0) return
      loadingNames = true
      const account = epoch, names = [...pendingNames]
      pendingNames.clear()
      try {
        const result = await chat.refreshSessionContactDisplayNames(names)
        if (!isCurrent(account) || !result.success || !result.contacts) return
        const state = useChatStore.getState()
        state.setSessions(state.sessions.map(session => {
          const displayName = pickDisplayName(result.contacts?.[session.username]?.displayName)
          return displayName && displayName !== session.username && displayName !== session.displayName
            ? { ...session, displayName } : session
        }))
      } catch { /* The notification and session list already have their fallback presentation. */ }
      finally { loadingNames = false; if (pendingNames.size) void enrichNames() }
    }

    const readSessions = async () => {
      if (disposed) return
      if (readingSessions) { sessionsQueued = true; return }
      readingSessions = true
      const account = epoch
      try {
        const result = await chat.getSessions()
        if (!isCurrent(account) || !result.success || !Array.isArray(result.sessions)) return
        const previous = baseline
        baseline = new Map(result.sessions.map(session => [session.username, session]))
        if (!previous) return
        const state = useChatStore.getState()
        const stored = new Map(state.sessions.map(session => [session.username, session]))
        const sessions = result.sessions.map(session => {
          const saved = stored.get(session.username)
          if (!saved) return session
          return {
            ...session,
            displayName: session.displayName && session.displayName !== session.username ? session.displayName : saved.displayName || session.displayName,
            avatarUrl: session.avatarUrl || saved.avatarUrl,
            isMuted: session.isMuted ?? saved.isMuted,
            isFolded: session.isFolded ?? saved.isFolded
          }
        })
        state.setSessions(sessions)

        const viewedSession = viewingChatRef.current && document.visibilityState === 'visible' &&
          document.hasFocus() && document.querySelector('.message-area') ? state.currentSessionId : null
        // Keep the freshest message on the single desktop card when updates arrive together.
        const incoming = sessions.filter(session => session.username !== viewedSession &&
          hasIncomingSessionActivity(previous.get(session.username), session))
        incoming.sort((a, b) => a.lastTimestamp - b.lastTimestamp)
        for (const session of incoming) {
          const displayName = pickDisplayName(session.displayName)?.trim()
          const title = !displayName || (displayName === session.username && /^accountid_/i.test(displayName))
            ? '微信新消息' : displayName
          const sender = session.username.endsWith('@chatroom') ? pickDisplayName(session.lastSenderDisplayName) : undefined
          const content = session.summary || '[新消息]'
          void notification.show({
            channel: 'wechat-message',
            title,
            content: sender ? sender + '：' + content : content,
            avatarUrl: session.avatarUrl,
            sessionId: session.username
          }).catch(() => {})
        }
        for (const session of sessions) {
          if (hasSessionActivity(previous.get(session.username), session)) pendingNames.add(session.username)
        }
        void enrichNames()
      } catch { /* Keep the previous baseline for the next database event. */ }
      finally {
        readingSessions = false
        if (sessionsQueued) { sessionsQueued = false; scheduleSessions() }
      }
    }

    const scheduleSessions = () => {
      if (disposed) return
      if (readingSessions) { sessionsQueued = true; return }
      // Hidden Chromium windows throttle timers. Handle incoming IPC immediately.
      if (document.visibilityState === 'hidden') { void readSessions(); return }
      if (!sessionTimer) {
        sessionTimer = setTimeout(() => { sessionTimer = undefined; void readSessions() }, CHANGE_BATCH_MS)
      }
    }

    const removeMonitor = chat.onWcdbChange((_event, data) => {
      try {
        const pulse = JSON.parse(data.json)
        const table = String(pulse.table || '')
        const messageChanged = pulse.messageChanged === true || /^(message|msg_)/i.test(table)
        const sessionChanged = pulse.sessionChanged ?? /^session(?:table)?$/i.test(table)
        if (sessionChanged || (messageChanged && pulse.source !== 'open-snapshot')) scheduleSessions()
        if (messageChanged || (sessionChanged && pulse.source !== 'open-snapshot')) scheduleTail()
      } catch { /* Other providers may report non-chat changes. */ }
    })

    const resetAccount = () => { epoch++; baseline = undefined; revision = undefined; pendingNames.clear(); scheduleSessions(); scheduleTail() }
    const removeConfig = config.onChanged(({ key }) => {
      if (key === 'dbPath' || key === 'myAccountId' || key === 'decryptKey') resetAccount()
    })
    const removeStore = useChatStore.subscribe((state, before) => {
      if (state.currentSessionId !== before.currentSessionId || state.isConnected !== before.isConnected ||
        (before.isLoadingMessages && !state.isLoadingMessages)) scheduleTail()
    })
    const wake = () => { scheduleTail(0); scheduleSessions() }
    const sent = () => {
      scheduleTail(0)
      clearTimeout(sendFollowup)
      sendFollowup = setTimeout(() => scheduleTail(0), 260)
    }
    const fallback = setInterval(() => { scheduleTail(0); if (!baseline) scheduleSessions() }, 1800)
    window.addEventListener('focus', wake)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('wechat-message-submitted', sent)
    window.addEventListener('accountId-changed', resetAccount)
    scheduleSessions()
    scheduleTail(0)
    return () => {
      disposed = true
      clearInterval(fallback)
      clearTimeout(tailTimer)
      clearTimeout(sessionTimer)
      clearTimeout(sendFollowup)
      removeMonitor()
      removeConfig()
      removeStore()
      window.removeEventListener('focus', wake)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('wechat-message-submitted', sent)
      window.removeEventListener('accountId-changed', resetAccount)
    }
  }, [enabled, databaseReady])

  return null
}
