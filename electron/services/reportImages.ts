import type { BrowserWindow } from 'electron'
import { isAbsolute, join } from 'node:path'
import { mkdir, open, rmdir, unlink } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'

export async function captureReportFrame(win: BrowserWindow) {
  const page = win.webContents
  const url = page.getURL()
  const current = () => !win.isDestroyed() && !page.isDestroyed() && page.getURL() === url
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!current()) throw new Error('报告窗口已切换')
    try {
      const image = await page.capturePage()
      if (!current()) throw new Error('报告窗口已切换')
      if (!image.isEmpty()) return image
    } catch (error) {
      if (!/UnknownVizError|frame sink|surface unavailable/i.test(String(error))) throw error
    }
    if (attempt < 2) await pause(attempt ? 400 : 120)
  }
  throw new Error('暂时无法获取报告画面，请保持报告窗口可见后重试')
}

type Payload = { baseDir: string; folderName: string; images: Array<{ name: string; dataUrl: string }> }
const pngPrefix = 'data:image/png;base64,'
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452','hex')
const pngEnd = Buffer.from('0000000049454e44ae426082','hex')

async function allocateDirectory(base: string, folder: string) {
  for (let n = 1; n <= 10000; n++) {
    const dir = join(base, n === 1 ? folder : folder + '_' + n)
    try {
      await mkdir(dir)
      return dir
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    }
  }
  throw new Error('同名报告过多，请选择其他目录')
}

export async function exportReportImages({ baseDir, folderName, images }: Payload) {
  if (typeof baseDir !== 'string' || !isAbsolute(baseDir) || typeof folderName !== 'string' ||
      !/^(?:\d{4}|历史以来)(年度|双人)报告_分页面$/.test(folderName) ||
      !Array.isArray(images) || images.length !== (folderName.includes('双人') ? 9 : 11)) {
    throw new Error('报告页数或保存目录无效')
  }
  for (const [i, image] of images.entries()) {
    if (typeof image?.name !== 'string' || !/^P\d\d_[A-Z0-9_]+\.png$/.test(image.name) ||
        Number(image.name.slice(1,3)) !== i || typeof image.dataUrl !== 'string' ||
        !image.dataUrl.startsWith(pngPrefix)) throw new Error('报告第 ' + (i + 1) + ' 页缺失或格式无效')
  }
  // Reserve the directory in one step. Concurrent exports must never share a target.
  const dir = await allocateDirectory(baseDir, folderName)
  const created: string[] = []
  try {
    for (const image of images) {
      const bytes = Buffer.from(image.dataUrl.slice(pngPrefix.length), 'base64')
      if (bytes.length < 57 || !bytes.subarray(0,16).equals(pngHeader) ||
          !bytes.subarray(-12).equals(pngEnd) || !bytes.readUInt32BE(16) || !bytes.readUInt32BE(20)) {
        throw new Error('报告截图为空或不完整，请重新导出')
      }
      const file = join(dir, image.name)
      const handle = await open(file, 'wx')
      created.push(file)
      try { await handle.writeFile(bytes) } finally { await handle.close() }
    }
    return dir
  } catch (error) {
    // Only undo files we actually created. Do not remove other directory contents.
    await Promise.allSettled(created.map(file => unlink(file)))
    await rmdir(dir).catch(() => {})
    throw error
  }
}