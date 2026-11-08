import { existsSync, readdirSync, statSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

const directory = (file: string) => { try { return statSync(file).isDirectory() } catch { return false } }
export function resolveWeChatAccountDir(dbPath: string, accountId: string): string | null {
  if (!dbPath?.trim() || !accountId?.trim()) return null
  const requested = accountId.trim().toLowerCase()
  if (/[\\/\0]/.test(requested) || requested === '.' || requested === '..') return null
  const matches = (name: string) => { const lower = name.toLowerCase(); return lower === requested || lower.startsWith(requested + '_') }
  const valid = (file: string) => directory(join(file, 'db_storage'))
  const session = (file: string) => [join(file, 'db_storage/session/session.db'), join(file, 'db_storage/session.db')].some(existsSync)
  let root = resolve(dbPath.trim())
  try {
    if (statSync(root).isFile()) root = dirname(root)
    // Permit the account folder, db_storage, or a database inside db_storage.
    let current = root
    for (let depth = 0; depth < 4; depth++) {
      if (basename(current).toLowerCase() === 'db_storage') {
        const account = dirname(current)
        return matches(basename(account)) && valid(account) ? account : null
      }
      if (matches(basename(current)) && valid(current)) return current
      const parent = dirname(current)
      if (parent === current) break
      current = parent
    }
    const candidates = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && matches(e.name)).map(e => join(root, e.name)).filter(valid)
    candidates.sort((a, b) => Number(session(b)) - Number(session(a)) || Number(basename(b).toLowerCase() === requested) - Number(basename(a).toLowerCase() === requested) || statSync(b).mtimeMs - statSync(a).mtimeMs)
    return candidates[0] || null
  } catch { return null }
}
