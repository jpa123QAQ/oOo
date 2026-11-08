import { open, rename } from 'node:fs/promises'

/** Decrypt the encrypted prefix in place; never load the complete video. */
export async function finalizeSnsVideo(part: string, destination: string, key: string | undefined, keystream: (key: string) => Promise<Buffer>) {
  const file = await open(part, 'r+')
  try {
    const size = (await file.stat()).size
    if (size < 12 || size > 2 * 1024 ** 3) throw Error('朋友圈视频长度无效或超过 2GB')
    const header = Buffer.alloc(Math.min(size, 131072)), { bytesRead } = await file.read(header, 0, header.length, 0)
    if (bytesRead !== header.length) throw Error('视频文件不完整')
    if (header.subarray(4, 8).toString('ascii') !== 'ftyp') {
      if (!key?.trim()) throw Error('视频需要有效的解密密钥')
      const stream = await keystream(key.trim()), decoded = Buffer.from(header)
      for (let i = 0; i < Math.min(stream.length, decoded.length); i++) decoded[i] ^= stream[i]
      if (decoded.subarray(4, 8).toString('ascii') !== 'ftyp') throw Error('视频解密失败：无法识别 MP4 文件')
      let written = 0
      while (written < decoded.length) { const result = await file.write(decoded, written, decoded.length - written, written); if (!result.bytesWritten) throw Error('视频缓存写入未完成'); written += result.bytesWritten }
    }
    await file.sync()
  } finally { await file.close() }
  await rename(part, destination)
  return destination
}
