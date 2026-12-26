import { useEffect, useState } from 'react'
import { themes, useThemeStore, type ThemeId, type ThemeMode } from '../stores/themeStore'
import { normalizeInterfaceStyle } from '../utils/interfaceStyle'
import { normalizeNotificationStyle } from '../components/LiquidGlass/notificationMaterial'
import { normalizeGlassStrength } from '../utils/glassSettings'

/** A notification needs appearance settings, never the main app's data services. */
export function useNotificationAppearance() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let disposed = false, loading = false, dirty = false
    let timer: number | undefined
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
      timer = undefined
      if (disposed || loading) return
      loading = true
      dirty = false
      try {
        const { themeId, theme: mode, interfaceStyle: style, glassEffectEnabled: glass,
          glassBlurStrength: strength, notificationStyle: material } = await window.electronAPI.notification.appearance()
        if (disposed) return
        const state = useThemeStore.getState()
        const next = {
          currentTheme: themes.some(theme => theme.id === themeId) ? themeId as ThemeId : state.currentTheme,
          themeMode: mode === 'light' || mode === 'dark' || mode === 'system' ? mode as ThemeMode : state.themeMode,
          interfaceStyle: normalizeInterfaceStyle(style),
          notificationStyle: normalizeNotificationStyle(material),
          glassEffectEnabled: glass !== false,
          glassBlurStrength: normalizeGlassStrength(strength),
        }
        // The store persists writes. Ignore repeated or normalized-equal settings.
        if ((Object.keys(next) as (keyof typeof next)[]).some(key => next[key] !== state[key])) {
          useThemeStore.setState(next)
        }
      } catch { /* Retain the last local appearance when IPC is unavailable. */ }
      finally {
        loading = false
        if (!disposed) {
          apply()
          setReady(true)
          if (dirty) timer = window.setTimeout(load, 16)
        }
      }
    }
    const systemChanged = () => { if (useThemeStore.getState().themeMode === 'system') apply() }
    const remove = window.electronAPI.config.onChanged(({key}) => {
      if (disposed || !keys.includes(key)) return
      dirty = true
      if (!loading && timer === undefined) timer = window.setTimeout(load, 16)
    })
    media.addEventListener('change', systemChanged)
    void load()
    return () => { disposed = true; window.clearTimeout(timer); remove(); media.removeEventListener('change', systemChanged) }
  }, [])
  return ready
}
