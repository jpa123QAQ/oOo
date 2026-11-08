/** Independent SQLCipher 4 page reader; no upstream guarded WCDB binary is used.
 * Source format: https://www.zetetic.net/sqlcipher/design/
 * Always verifies page MACs and imports only complete committed WAL transactions.
 */
import { createDecipheriv, createHmac, pbkdf2Sync, randomUUID, timingSafeEqual } from 'node:crypto'
import { closeSync, existsSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, openSync, readSync, realpathSync, renameSync, statSync, unlinkSync, writeSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const PAGE = 4096
const RESERVED = 80
const HEADER = Buffer.from('SQLite format 3\0')
type Keys = { cipher: Buffer; mac: Buffer }

function exactRead(fd: number, length: number, position: number): Buffer {
  const data = Buffer.alloc(length)
  let offset = 0
  while (offset < length) {
    const count = readSync(fd, data, offset, length - offset, position + offset)
    if (count === 0) throw new Error('数据库快照在读取时被截断')
    offset += count
  }
  return data
}

function pageMac(page: Buffer, number: number, keys: Keys): Buffer {
  const pageNumber = Buffer.alloc(4)
  pageNumber.writeUInt32LE(number)
  return createHmac('sha512', keys.mac)
    .update(page.subarray(number === 1 ? 16 : 0, PAGE - 64))
    .update(pageNumber).digest()
}

function deriveKeys(first: Buffer, hexKey: string): Keys {
  if (!/^[a-fA-F0-9]{64}$/.test(hexKey)) throw new Error('数据库密钥必须为 64 位十六进制，不会写入日志')
  const input = Buffer.from(hexKey, 'hex')
  const salt = first.subarray(0, 16)
  const macSalt = Buffer.from(salt.map(byte => byte ^ 0x3a))
  const candidates = [
    () => Buffer.from(input),
    () => pbkdf2Sync(input, salt, 64000, 32, 'sha512'),
    () => pbkdf2Sync(input, salt, 256000, 32, 'sha512')
  ]
  try {
    for (const make of candidates) {
      const cipher = make()
      const mac = pbkdf2Sync(cipher, macSalt, 2, 32, 'sha512')
      const keys = { cipher, mac }
      if (timingSafeEqual(pageMac(first, 1, keys), first.subarray(PAGE - 64))) return keys
      cipher.fill(0); mac.fill(0)
    }
    throw new Error('数据库密钥、页格式或完整性校验不匹配')
  } finally { input.fill(0); macSalt.fill(0) }
}

function decryptPage(page: Buffer, number: number, keys: Keys): Buffer {
  if (!timingSafeEqual(pageMac(page, number, keys), page.subarray(PAGE - 64))) {
    throw new Error(`数据库第 ${number} 页完整性校验失败`)
  }
  const start = number === 1 ? 16 : 0
  const decipher = createDecipheriv('aes-256-cbc', keys.cipher, page.subarray(PAGE - RESERVED, PAGE - 64))
  decipher.setAutoPadding(false)
  const decrypted = Buffer.concat([decipher.update(page.subarray(start, PAGE - RESERVED)), decipher.final()])
  const plain = Buffer.alloc(PAGE)
  if (number === 1) HEADER.copy(plain)
  decrypted.copy(plain, start)
  decrypted.fill(0)
  if (number === 1 && (plain.readUInt16BE(16) !== PAGE || plain[20] !== RESERVED)) {
    throw new Error('数据库头部参数不受支持')
  }
  return plain
}

export function verifyOpenDatabaseKey(source: string, hexKey: string): void {
  const input = openSync(source, 'r')
  let keys: Keys | undefined
  try { keys = deriveKeys(exactRead(input, PAGE, 0), hexKey) }
  finally { closeSync(input); keys?.cipher.fill(0); keys?.mac.fill(0) }
}

/** Internal native schema operations use the authenticated raw cipher key. */
export function authenticatedCipherKey(source: string, hexKey: string): Buffer {
  const input = openSync(source, 'r')
  let keys: Keys | undefined
  try { keys = deriveKeys(exactRead(input, PAGE, 0), hexKey); return Buffer.from(keys.cipher) }
  finally { closeSync(input); keys?.cipher.fill(0); keys?.mac.fill(0) }
}

function checksum(data: Buffer, little: boolean, initial: [number, number] = [0, 0]): [number, number] {
  if (data.length % 8) throw new Error('WAL 校验长度无效')
  let [a, b] = initial
  for (let offset = 0; offset < data.length; offset += 8) {
    const first = little ? data.readUInt32LE(offset) : data.readUInt32BE(offset)
    const second = little ? data.readUInt32LE(offset + 4) : data.readUInt32BE(offset + 4)
    a = (a + first + b) >>> 0
    b = (b + second + a) >>> 0
  }
  return [a, b]
}

function importWal(walFd: number, outputFd: number, keys: Keys, salt: Buffer, basePages: number): { pages: number; frames: number } {
  const size = fstatSync(walFd).size
  if (size === 0) return { pages: 0, frames: 0 }
  if (size < 32) throw new Error('WAL 头部不完整')
  const header = exactRead(walFd, 32, 0)
  const magic = header.readUInt32BE(0)
  if (![0x377f0682, 0x377f0683].includes(magic) || header.readUInt32BE(8) !== PAGE || header.readUInt32BE(4) !== 3007000) {
    throw new Error('WAL 格式不受支持')
  }
  const little = magic === 0x377f0682
  let current = checksum(header.subarray(0, 24), little)
  if (current[0] !== header.readUInt32BE(24) || current[1] !== header.readUInt32BE(28)) throw new Error('WAL 头部校验失败')
  const count = Math.floor((size - 32) / (24 + PAGE))
  let committed = 0, pages = 0
  for (let index = 0; index < count; index++) {
    const frame = exactRead(walFd, 24 + PAGE, 32 + index * (24 + PAGE))
    if (!frame.subarray(8, 16).equals(header.subarray(16, 24))) break
    current = checksum(frame.subarray(0, 8), little, current)
    current = checksum(frame.subarray(24), little, current)
    if (current[0] !== frame.readUInt32BE(16) || current[1] !== frame.readUInt32BE(20)) break
    const number = frame.readUInt32BE(0)
    if (number < 1 || number > basePages + count) throw new Error('WAL 页号无效')
    if (frame.readUInt32BE(4) > basePages + count) throw new Error('WAL 提交长度无效')
    if (frame.readUInt32BE(4) > 0) { committed = index + 1; pages = frame.readUInt32BE(4) }
  }
  // A malformed or torn tail is never interpreted as a committed transaction.
  // Verify every authenticated page of the last valid committed prefix before applying.
  for (let index = 0; index < committed; index++) {
    const frame = exactRead(walFd, 24 + PAGE, 32 + index * (24 + PAGE))
    const number = frame.readUInt32BE(0)
    if (number > pages) continue // Pages discarded by the last committed truncation.
    const page = frame.subarray(24)
    if (number === 1 && !page.subarray(0, 16).equals(salt)) throw new Error('WAL 与主数据库的盐不匹配')
    const plain = decryptPage(page, number, keys)
    writeSync(outputFd, plain, 0, PAGE, (number - 1) * PAGE)
    plain.fill(0)
  }
  return { pages, frames: committed }
}

export function createOpenDatabaseSnapshot(source: string, destination: string, hexKey: string): { encrypted: boolean; walFrames: number } {
  const canonicalSource = realpathSync(source)
  const resolvedDestination = resolve(realpathSync(dirname(destination)), destination.split(/[\\/]/).pop()!)
  if (canonicalSource.toLowerCase() === resolvedDestination.toLowerCase() ||
    (existsSync(destination) && (lstatSync(destination).isSymbolicLink() || realpathSync(destination).toLowerCase() === canonicalSource.toLowerCase()))) {
    throw new Error('快照目标不能覆盖源数据库或符号链接')
  }
  const temporary = join(dirname(destination), `.snapshot-${randomUUID()}.tmp`)
  let input: number | undefined, output: number | undefined, wal: number | undefined, keys: Keys | undefined
  let success = false
  try {
    input = openSync(source, 'r')
    const before = fstatSync(input, { bigint: true })
    if (before.size < BigInt(PAGE) || before.size % BigInt(PAGE) !== 0n) throw new Error('数据库长度不是完整的 4096 字节页')
    const first = exactRead(input, PAGE, 0)
    const encrypted = !first.subarray(0, 16).equals(HEADER)
    if (!encrypted) throw new Error('此入口只接受经过认证的 SQLCipher 数据库')
    keys = deriveKeys(first, hexKey)
    output = openSync(temporary, 'wx', 0o600)
    for (let number = 1; BigInt(number) <= before.size / BigInt(PAGE); number++) {
      const page = number === 1 ? first : exactRead(input, PAGE, (number - 1) * PAGE)
      const plain = decryptPage(page, number, keys)
      writeSync(output, plain, 0, PAGE, (number - 1) * PAGE)
      plain.fill(0)
    }
    let walFrames = 0
    const walPath = source + '-wal'
    const walExisted = existsSync(walPath)
    if (walExisted) {
      wal = openSync(walPath, 'r')
      const walBefore = fstatSync(wal, { bigint: true })
      const result = importWal(wal, output, keys, first.subarray(0, 16), Number(before.size / BigInt(PAGE)))
      walFrames = result.frames
      if (result.pages > 0) {
        ftruncateSync(output, result.pages * PAGE)
      }
      const walAfter = fstatSync(wal, { bigint: true })
      if (walBefore.size !== walAfter.size || walBefore.mtimeNs !== walAfter.mtimeNs || !existsSync(walPath) || statSync(walPath, { bigint: true }).ino !== walBefore.ino) throw new Error('WAL 正在变化，请重试快照')
    }
    const after = fstatSync(input, { bigint: true })
    if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || statSync(source, { bigint: true }).ino !== before.ino || existsSync(walPath) !== walExisted) throw new Error('数据库正在变化，请重试快照')
    // This standalone snapshot already contains the committed WAL prefix.
    writeSync(output, Buffer.from([1, 1]), 0, 2, 18)
    fsyncSync(output)
    closeSync(output); output = undefined
    // The caller owns a private cache directory. Never write to the source file.
    renameSync(temporary, destination)
    success = true
    return { encrypted, walFrames }
  } finally {
    if (input !== undefined) closeSync(input)
    if (output !== undefined) closeSync(output)
    if (wal !== undefined) closeSync(wal)
    keys?.cipher.fill(0); keys?.mac.fill(0)
    if (!success && existsSync(temporary)) unlinkSync(temporary)
  }
}
