/**
 * Optional bundled providers for the local Alpha-rebuild work.
 * Provider provenance and hashes live in resources/rebuild-components.json.
 * No provider is executed by resolving its path.
 */
import { existsSync, readFileSync, realpathSync } from 'fs'
import { createHash } from 'crypto'
import { dirname, isAbsolute, join, relative } from 'path'

export type RebuildComponentKind = 'wcdb' | 'image' | 'welive' | 'key' | 'readonlyKey' | 'sqlcipher' | 'sender'
type Manifest = { files: Record<string, string>; components: Record<RebuildComponentKind, { path: string; dependencies: string[] }>; disabled_components?: string[] }

export function validateRebuildComponent(root: string, kind: RebuildComponentKind): string | null {
  try {
    const base = realpathSync(root)
    const manifest = JSON.parse(readFileSync(join(base, 'rebuild-components.json'), 'utf8')) as Manifest
    if (manifest.disabled_components?.includes(kind)) return null
    const spec = manifest.components[kind]
    if (!spec || !Array.isArray(spec.dependencies)) return null
    let result: string | null = null
    for (const file of [spec.path, ...spec.dependencies]) {
      if (typeof file !== 'string' || isAbsolute(file)) return null
      const target = realpathSync(join(base, file))
      const inside = relative(base, target)
      if (!inside || inside.startsWith('..') || isAbsolute(inside)) return null
      const expected = manifest.files[file]
      if (!/^[a-f0-9]{64}$/.test(expected || '')) return null
      if (createHash('sha256').update(readFileSync(target)).digest('hex') !== expected) return null
      if (file === spec.path) result = target
    }
    return result
  } catch {
    return null
  }
}

export function resolveBundledRebuildComponent(kind: RebuildComponentKind): string | null {
  if (process.platform !== 'win32' || process.arch !== 'x64') return null
  const roots = [join(process.cwd(), 'resources')]
  if (process.resourcesPath) roots.unshift(join(process.resourcesPath, 'resources'))
  try {
    const { app } = require('electron')
    if (app?.getAppPath) roots.push(join(app.getAppPath(), 'resources'))
  } catch { /* Node test and worker contexts use the explicit working directory. */ }
  for (const root of roots) {
    if (!existsSync(join(root, 'rebuild-components.json'))) continue
    const result = validateRebuildComponent(root, kind)
    if (result) return result
  }
  return null
}
