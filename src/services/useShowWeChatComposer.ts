import { useEffect, useState } from 'react'
import { CONFIG_KEYS, getShowWeChatComposer } from './config'

export function useShowWeChatComposer() {
  const [visible, setVisible] = useState<boolean>()

  useEffect(() => {
    let generation = 0
    const refresh = async () => {
      const current = ++generation
      try {
        const value = await getShowWeChatComposer()
        if (current === generation) setVisible(value)
      } catch {
        if (current === generation) setVisible(previous => previous ?? true)
      }
    }
    const unsubscribe = window.electronAPI.config.onChanged(({ key }) => {
      if (key === CONFIG_KEYS.SHOW_WECHAT_COMPOSER) void refresh()
    })
    void refresh()
    return () => {
      generation++
      unsubscribe()
    }
  }, [])

  return visible
}
