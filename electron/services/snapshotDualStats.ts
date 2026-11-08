import { snapshotMessageText } from './snapshotMessageContent'

export class SnapshotDualStats {
  private counts = { total: 0, words: 0, image: 0, voice: 0, emoji: 0 }
  private phrases = new Map<string, number>()
  private own = new Map<string, number>()
  private peer = new Map<string, number>()
  private emojis = new Map<string, { md5: string; is_me: boolean; count: number; url?: string }>()
  private days = new Set<string>()
  private monthly: Record<string, number> = {}
  private heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  private initiative = { initiated: 0, received: 0 }
  private response = { sum: 0, fastest: Infinity, count: 0 }
  private last?: { time: number; sent: boolean | undefined }
  add(row: Record<string, any>): void {
    const time = Number(row.create_time), date = new Date(time * 1000), type = Number(BigInt(row.local_type || 1) & 0xffffffffn)
    if (!Number.isFinite(date.getTime())) return
    const sent = row.computed_is_send === 1 ? true : row.computed_is_send === 0 ? false : undefined
    const text = snapshotMessageText(row.message_content) || snapshotMessageText(row.compress_content)
    this.counts.total++
    if (type === 3) this.counts.image++
    if (type === 34) this.counts.voice++
    if (type === 47) {
      this.counts.emoji++
      const md5 = /\bmd5\s*=\s*['"]([a-f0-9]{32})['"]/i.exec(text)?.[1]
      if (md5 && sent !== undefined) { const id = md5 + ':' + sent, entry = this.emojis.get(id) || { md5, is_me: sent, count: 0, url: /\bcdnurl\s*=\s*['"]([^'"]+)['"]/i.exec(text)?.[1]?.replace(/&amp;/g, '&') }; entry.count++; this.emojis.set(id, entry) }
    }
    if (type === 1) {
      this.counts.words += [...text.replace(/\s/g, '')].length
      const phrase = text.trim()
      if (phrase && phrase.length <= 30 && !phrase.includes('<')) {
        this.phrases.set(phrase, (this.phrases.get(phrase) || 0) + 1)
        if (sent !== undefined) { const map = sent ? this.own : this.peer; map.set(phrase, (map.get(phrase) || 0) + 1) }
      }
    }
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`, month = String(date.getMonth() + 1)
    this.days.add(day); this.monthly[month] = (this.monthly[month] || 0) + 1; this.heatmap[(date.getDay() + 6) % 7][date.getHours()]++
    if (sent !== undefined && (!this.last || time - this.last.time >= 3600)) { if (sent) this.initiative.initiated++; else this.initiative.received++ }
    if (this.last?.sent === false && sent === true && time >= this.last.time && time - this.last.time < 3600) { const delay = time - this.last.time; this.response.sum += delay; this.response.fastest = Math.min(this.response.fastest, delay); this.response.count++ }
    this.last = { time, sent }
  }
  finish() {
    const list = (map: Map<string, number>) => [...map].filter(([, count]) => count >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 32).map(([phrase, count]) => ({ phrase, count }))
    let streak = { days: 0, startDate: '', endDate: '' }, length = 0, start = '', previous = NaN
    for (const day of [...this.days].sort()) { const [y, m, d] = day.split('-').map(Number), index = Date.UTC(y, m - 1, d) / 86400000; if (index !== previous + 1) { length = 0; start = day }; length++; if (length > streak.days) streak = { days: length, startDate: start, endDate: day }; previous = index }
    return { counts: this.counts, phrases: list(this.phrases), myPhrases: list(this.own), friendPhrases: list(this.peer), emojis: [...this.emojis.values()], heatmap: this.heatmap, initiative: this.initiative, response: { avg: this.response.count ? this.response.sum / this.response.count : 0, fastest: this.response.count ? this.response.fastest : 0, count: this.response.count }, monthly: this.monthly, streak }
  }
}
