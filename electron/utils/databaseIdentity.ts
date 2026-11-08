import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
export function databaseIdentity(accountDir: string, hexKey: string): string {
  const absolute = resolve(String(accountDir || ''))
  return `${process.platform === 'win32' ? absolute.toLowerCase() : absolute}\u0000${createHash('sha256').update(String(hexKey || '')).digest('hex')}`
}
