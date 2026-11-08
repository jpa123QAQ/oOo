import { app } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ConfigService } from './config'
import { atomicFile, contained, digest } from './rebuildTransferCommon'

export function recoveredRoot(scope?: string) {
  const cfg = new ConfigService(), identity = scope || `${cfg.get('dbPath')}\0${cfg.get('myAccountId')}`
  return join(app.getPath('userData'), 'recovered-media', digest(identity).slice(0, 24))
}
export async function registerRecoveredMedia(scope: string, kind: string, md5: string, path: string) {
  if (!/^[a-f0-9]{32}$/.test(md5)) return
  const root = recoveredRoot(scope), relativePath = path.slice(root.length + 1)
  if (contained(root, relativePath) !== path) throw new Error('补齐文件路径无效')
  await atomicFile(join(root, `${kind}-${md5}.json`), JSON.stringify({ file: relativePath }))
}
export function findRecoveredMedia(kind: string, md5?: string): string | undefined {
  if (!md5 || !/^[a-f0-9]{32}$/i.test(md5)) return
  try {
    const root = recoveredRoot(), metadata = JSON.parse(readFileSync(join(root, `${kind}-${md5.toLowerCase()}.json`), 'utf8'))
    const path = contained(root, metadata.file)
    if (existsSync(path)) return path
  } catch { /* A stale recovery index does not override the normal resolver. */ }
}
