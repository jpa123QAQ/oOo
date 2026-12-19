import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter, useLocation } from 'react-router-dom'
import App from './App'
import './styles/main.scss'
import './styles/alpha-layout.scss'
import './styles/interface-style.scss'
import './styles/rhine-terminal.scss'
import './styles/design-presets.scss'
import './styles/studio-motion.scss'
import './styles/surface-polish.scss'
import './styles/nature-styles.scss'
import './styles/workspace.scss'
import './styles/starlight.scss'
import './styles/editions.scss'
import './styles/rounded.scss'
import { normalizeInterfaceStyle } from './utils/interfaceStyle'
import { GlobalGlassController } from './components/GlassEffectSettings'
import { CustomAppearanceController } from './components/CustomAppearance'

const RelationshipAchievementsDemoPage = React.lazy(() => import('./pages/RelationshipAchievementsPage'))
const ErrorReferencePage = React.lazy(() => import('./pages/ErrorReferencePage'))

const isRelationshipAchievementsDemo = import.meta.env.DEV &&
  new URLSearchParams(window.location.search).get('relationship-achievements-demo') === '1'
const isErrorReferenceWindow = window.location.hash.startsWith('#/error-reference-window')

function ErrorReferenceWindowApp() {
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    let configuredMode = 'system'

    const applyTheme = (themeId: unknown, mode: unknown, style?: unknown) => {
      if (style !== undefined) document.documentElement.dataset.interfaceStyle = normalizeInterfaceStyle(style)
      configuredMode = mode === 'light' || mode === 'dark' ? mode : 'system'
      const effectiveMode = configuredMode === 'system'
        ? (media.matches ? 'dark' : 'light')
        : configuredMode
      document.documentElement.setAttribute('data-theme', effectiveMode)
      document.documentElement.setAttribute('data-mode', effectiveMode)
      document.documentElement.setAttribute('data-accent-theme', typeof themeId === 'string' && themeId ? themeId : 'cloud-dancer')
      document.documentElement.classList.toggle('dark', effectiveMode === 'dark')
    }

    void Promise.all([
      window.electronAPI.config.get('themeId'),
      window.electronAPI.config.get('theme'),
      window.electronAPI.config.get('interfaceStyle'),
    ]).then(([themeId, mode, style]) => applyTheme(themeId, mode, style)).catch(() => applyTheme('cloud-dancer', 'system', 'default'))
    const removeStyle = window.electronAPI.config.onChanged(({ key }) => { if (key === 'interfaceStyle') void window.electronAPI.config.get(key).then(style => { document.documentElement.dataset.interfaceStyle = normalizeInterfaceStyle(style) }) })

    const handleSystemThemeChange = () => {
      if (configuredMode === 'system') {
        const themeId = document.documentElement.getAttribute('data-accent-theme') || 'cloud-dancer'
        applyTheme(themeId, 'system')
      }
    }
    media.addEventListener('change', handleSystemThemeChange)
    document.title = '报错核对 · oOo'
    return () => { media.removeEventListener('change', handleSystemThemeChange); removeStyle() }
  }, [])

  return (
    <React.Suspense fallback={null}>
      <ErrorReferencePage />
    </React.Suspense>
  )
}

function RouteAppearance(){
  const {pathname,search}=useLocation()
  return <CustomAppearanceController path={pathname+search}/>
}

ReactDOM.createRoot(document.getElementById('app')!).render(
  <React.StrictMode>
    <GlobalGlassController/>
    <HashRouter>
      <RouteAppearance/>
      {isErrorReferenceWindow ? (
        <ErrorReferenceWindowApp />
      ) : isRelationshipAchievementsDemo ? (
        <React.Suspense fallback={null}>
          <RelationshipAchievementsDemoPage demo />
        </React.Suspense>
      ) : <App />}
    </HashRouter>
  </React.StrictMode>
)
