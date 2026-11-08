import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isIP } from 'node:net'

export function isTrustedRendererUrl(raw: string, entryFiles: string[], developmentUrl?: string): boolean {
  try {
    const url = new URL(raw)
    if (url.username || url.password) return false
    if (developmentUrl) {
      const development = new URL(developmentUrl)
      return ['http:', 'https:'].includes(url.protocol) && url.origin === development.origin && ['/', '/index.html', '/splash.html', '/notification.html'].includes(url.pathname)
    }
    if (url.protocol !== 'file:') return false
    const actual = resolve(fileURLToPath(url)).toLowerCase()
    return entryFiles.some(file => actual === resolve(file).toLowerCase())
  } catch { return false }
}

export function redactDiagnostic(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[省略]'
  if (typeof value === 'string') return value.slice(0, 4096).replace(/\b[a-f0-9]{32,}\b/gi, '[密钥已隐藏]').replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [已隐藏]')
  if (Array.isArray(value)) return value.slice(0, 100).map(item => redactDiagnostic(item, depth + 1))
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [key, /key|password|secret|token|cookie|authorization/i.test(key) && typeof item !== 'boolean' ? '[已隐藏]' : redactDiagnostic(item, depth + 1)]))
  return value
}

export function allowLocalApiRequest(hostHeader: string, origin: string, listenHost: string, port: number): boolean {
  try {
    if (!hostHeader || /[\s@/\\]/.test(hostHeader)) return false
    const host = new URL('http://' + hostHeader)
    const hostname = host.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    if (Number(host.port || 80) !== port) return false
    const bound = listenHost.replace(/^\[|\]$/g, '').toLowerCase()
    const loopback = ['localhost', '127.0.0.1', '::1']
    const hostAllowed = loopback.includes(bound) ? loopback.includes(hostname) : ['0.0.0.0', '::'].includes(bound) ? Boolean(isIP(hostname)) || hostname === 'localhost' : hostname === bound
    if (!hostAllowed) return false
    if (origin) {
      const from = new URL(origin)
      if (!['http:', 'https:'].includes(from.protocol) || from.username || from.password || !loopback.includes(from.hostname.replace(/^\[|\]$/g, '').toLowerCase())) return false
    }
    return true
  } catch { return false }
}
