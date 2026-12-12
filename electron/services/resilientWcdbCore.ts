import { WcdbCore } from './wcdbCore'
import { OpenWcdbCore } from './openWcdbCore'

/** Keep externally supplied providers usable, with an independently implemented
 * snapshot backend when their initialization or connection fails. */
export function createResilientWcdbCore(exportSnapshot = false): WcdbCore {
  const native = new WcdbCore()
  const independent = new OpenWcdbCore(exportSnapshot)
  let active = false
  let preferred = false
  let externallyConfigured = false
  return new Proxy(native, {
    get(target, property: string) {
      if (property === 'setPaths') return (resources: string, data: string) => { target.setPaths(resources, data); independent.setPaths(resources, data) }
      if (property === 'setLibPath') return (file: string) => { externallyConfigured = Boolean(String(file || '').trim()); target.setLibPath(file) }
      if (property === 'open') return async (directory: string, key: string) => {
        if (externallyConfigured && !preferred && await target.open(directory, key)) { active = false; return true }
        target.close()
        const opened = await independent.open(directory, key)
        active = opened; preferred = opened || preferred
        return opened
      }
      if (property === 'testConnection') return async (directory: string, key: string) => {
        if (externallyConfigured && !preferred) {
          const nativeResult = await target.testConnection(directory, key)
          if (nativeResult.success) return nativeResult
        }
        const result = await independent.testConnection(directory, key)
        if (result.success) preferred = true
        return result
      }
      if (property === 'getLastInitError') return () => independent.getLastInitError() || (active ? null : target.getLastInitError())
      if (property === 'getStatus') return () => active ? independent.getStatus() : { backend: 'native' }
      if (property === 'close' || property === 'shutdown') return () => { independent.close(); target.close(); active = false }
      if (active) {
        const value = Reflect.get(independent, property)
        if (typeof value === 'function') return value.bind(independent)
        if (property === 'getLogs') return async () => ({ success: true, logs: ['独立快照模式：源微信数据库只读；修改保存在本版本数据目录'] })
        return async () => ({ success: false, error: `独立快照模式尚未实现此能力：${property}` })
      }
      const value = Reflect.get(target, property)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}
