import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type DatabaseKeyring = Record<string, string>
const marker = Buffer.from('ALPHAKEY1')
function location(profile: string, account: string, secret: string) {
  if (!/^[a-f0-9]{64}$/i.test(secret)) throw Error('数据库密钥格式不正确')
  const scope = createHash('sha256').update(realpathSync(account).toLowerCase()).digest()
  const prefix = scope.toString('hex'), revision = createHash('sha256').update(Buffer.from(secret, 'hex')).digest('hex').slice(0, 16)
  return { file: join(profile, 'database-keyrings', prefix + '.' + revision + '.bin'), legacy: join(profile, 'database-keyrings', prefix + '.bin'), prefix, scope, key: Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'hex'), scope, 'Alpha database keyring v1', 32)) }
}
function checked(value: unknown): DatabaseKeyring {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length > 1024) throw Error('数据库密钥映射格式不正确')
  const result: DatabaseKeyring = Object.create(null)
  for (const [salt, key] of Object.entries(value)) {
    if (!/^[a-f0-9]{32}$/i.test(salt) || typeof key !== 'string' || !/^[a-f0-9]{64}$/i.test(key)) throw Error('数据库密钥映射格式不正确')
    result[salt.toLowerCase()] = key.toLowerCase()
  }
  return result
}
export function saveDatabaseKeyring(profile: string, account: string, secret: string, values: unknown): void {
  const { file, scope, key } = location(profile, account, secret), temporary = file + '.' + randomUUID() + '.tmp'
  let plain: Buffer | undefined
  try {
    const incoming = checked(values)
    let previous: DatabaseKeyring = Object.create(null)
    try { previous = loadDatabaseKeyring(profile, account, secret) } catch { /* A fresh verified connection key may not have a matching revision yet. */ }
    const ring = checked({ ...previous, ...incoming }), nonce = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(scope); plain = Buffer.from(JSON.stringify(ring))
    const encrypted = Buffer.concat([cipher.update(plain), cipher.final()])
    mkdirSync(join(profile, 'database-keyrings'), { recursive: true, mode: 0o700 })
    if (lstatSync(join(profile, 'database-keyrings')).isSymbolicLink() || (existsSync(file) && lstatSync(file).isSymbolicLink())) throw Error('密钥存储目录不能是符号链接')
    writeFileSync(temporary, Buffer.concat([marker, nonce, cipher.getAuthTag(), encrypted]), { flag: 'wx', mode: 0o600 }); renameSync(temporary, file)
  } finally { key.fill(0); plain?.fill(0); if (existsSync(temporary)) unlinkSync(temporary) }
}
export function loadDatabaseKeyring(profile: string, account: string, secret: string): DatabaseKeyring {
  const { file: current, legacy, prefix, scope, key } = location(profile, account, secret)
  const file = existsSync(current) ? current : legacy
  let plain: Buffer | undefined
  try {
    if (!existsSync(file)) {
      const directory = join(profile, 'database-keyrings')
      if (existsSync(directory) && readdirSync(directory).some(name => name.startsWith(prefix + '.'))) throw Error('没有此连接密钥对应的映射')
      return Object.create(null)
    }
    if (lstatSync(file).isSymbolicLink() || lstatSync(join(profile, 'database-keyrings')).isSymbolicLink()) throw Error('密钥存储目录不能是符号链接')
    if (lstatSync(file).size > 200000) throw Error('数据库密钥映射超过大小上限')
    const data = readFileSync(file)
    if (data.length < 37 || !data.subarray(0, 9).equals(marker)) throw Error('数据库密钥映射格式不正确')
    const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(9, 21)); decipher.setAAD(scope); decipher.setAuthTag(data.subarray(21, 37))
    plain = Buffer.concat([decipher.update(data.subarray(37)), decipher.final()]); return checked(JSON.parse(plain.toString('utf8')))
  } catch { throw Error('数据库密钥映射无法验证，请重新自动获取密钥') }
  finally { key.fill(0); plain?.fill(0) }
}
