import { useEffect, useRef, useState, type RefObject } from 'react'

const waitForScene = async () => {
  await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  // Existing scene animations must finish before the native screenshot.
  await new Promise(resolve => setTimeout(resolve, 1700))
}

export function useReportExport(
  rootRef: RefObject<HTMLDivElement | null>,
  currentScene: number,
  setScene: (scene: number) => void,
  year: number | undefined,
  kind: '年度' | '双人',
  sceneNames: string[]
) {
  const busy = useRef(false)
  const reset = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [isExtracting, setIsExtracting] = useState(false)
  const [buttonText, setButtonText] = useState('EXTRACT RECORD')
  useEffect(() => () => clearTimeout(reset.current), [])

  const handleExtract = async () => {
    const root = rootRef.current
    if (!root || year == null || busy.current) return
    const route = window.location.href
    const current = () => rootRef.current === root && root.isConnected && window.location.href === route
    busy.current = true
    clearTimeout(reset.current)
    setIsExtracting(true)
    setButtonText('EXTRACT RECORD')
    try {
      const dir = await window.electronAPI.dialog.openDirectory({
        title: '选择导出文件夹', properties: ['openDirectory', 'createDirectory']
      })
      if (dir.canceled || !dir.filePaths?.[0] || !current()) return
      root.classList.add('exporting-scenes')
      const images: Array<{ name: string; dataUrl: string }> = []
      for (const [i, name] of sceneNames.entries()) {
        if (!current()) return
        setScene(i)
        setButtonText('EXTRACTING ' + (i + 1) + '/' + sceneNames.length)
        await waitForScene()
        if (!current()) return
        if (root.dataset.scene !== String(i)) throw new Error('报告页面尚未就绪')
        const result = await window.electronAPI.annualReport.captureCurrentWindow()
        if (!current()) return
        if (!result.success || !result.dataUrl) throw new Error(result.error || '未能获取报告截图')
        images.push({ name: 'P' + String(i).padStart(2, '0') + '_' + name + '.png', dataUrl: result.dataUrl })
      }
      const saved = await window.electronAPI.annualReport.exportImages({
        baseDir: dir.filePaths[0], folderName: (year === 0 ? '历史以来' : String(year)) + kind + '报告_分页面', images
      })
      if (!saved.success) throw new Error(saved.error || '未能保存报告')
      if (current()) setButtonText(kind === '双人' ? 'ARCHIVED' : 'SAVED TO DEVICE')
    } catch (error) {
      if (current()) {
        setButtonText('EXTRACT FAILED')
        alert('导出失败，请重试。\n' + (error instanceof Error ? error.message : String(error)))
      }
    } finally {
      root.classList.remove('exporting-scenes')
      busy.current = false
      setIsExtracting(false)
      if (current()) {
        setScene(currentScene)
        reset.current = setTimeout(() => setButtonText('EXTRACT RECORD'), 2200)
      }
    }
  }

  return { handleExtract, isExtracting, buttonText }
}