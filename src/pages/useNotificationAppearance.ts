import { useEffect, useState } from 'react'
import { themes, useThemeStore, type ThemeId, type ThemeMode } from '../stores/themeStore'
import { normalizeInterfaceStyle } from '../utils/interfaceStyle'
import { normalizeNotificationStyle } from '../components/LiquidGlass/notificationMaterial'
import { normalizeGlassStrength } from '../utils/glassSettings'

/** A notification needs appearance settings, never the main app's data services. */
export function useNotificationAppearance() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false, sequence = 0
    const media = matchMedia('(prefers-color-scheme: dark)')
    const keys = ['themeId', 'theme', 'interfaceStyle', 'glassEffectEnabled', 'glassBlurStrength', 'notificationStyle']
    const apply = () => {
      const state = useThemeStore.getState(), root = document.documentElement
      const mode = state.themeMode === 'system' ? media.matches ? 'dark' : 'light' : state.themeMode
      root.dataset.theme = mode
      root.dataset.mode = mode
      root.dataset.accentTheme = state.currentTheme
      root.dataset.interfaceStyle = state.interfaceStyle
      root.dataset.glass = state.glassEffectEnabled ? 'on' : 'off'
      root.style.setProperty('--global-glass-blur', `${state.glassEffectEnabled ? state.glassBlurStrength * .32 : 0}px`)
      root.classList.toggle('dark', mode === 'dark')
    }
    const load = async () => {
      const current = ++sequence
      try {
        const [themeId, mode, style, glass, strength, material] = await Promise.all(keys.map(key => window.electronAPI.config.get(key)))
        if (disposed || current !== sequence) return
        const state = useThemeStore.getState()
        useThemeStore.setState({
          currentTheme: themes.some(theme => theme.id === themeId) ? themeId as ThemeId : state.currentTheme,
          themeMode: mode === 'light' || mode === 'dark' || mode === 'system' ? mode as ThemeMode : state.themeMode,
          interfaceStyle: normalizeInterfaceStyle(style),
          notificationStyle: normalizeNotificationStyle(material),
          glassEffectEnabled: glass !== false,
          glassBlurStrength: normalizeGlassStrength(strength),
        })
      } catch { /* Retain the last local appearance when IPC is unavailable. */ }
      if (!disposed && current === sequence) { apply(); setReady(true) }
    }
    const systemChanged = () => { if (useThemeStore.getState().themeMode === 'system') apply() }
    const remove = window.electronAPI.config.onChanged(({key}) => { if (keys.includes(key)) void load() })
    media.addEventListener('change', systemChanged)
    void load()
    return () => { disposed = true; sequence++; remove(); media.removeEventListener('change', systemChanged) }
  }, [])
  return ready
}
