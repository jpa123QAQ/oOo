// Keep the same visual layers without importing routes, chat or AI modules.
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
import React from 'react'
import { createRoot } from 'react-dom/client'
import NotificationWindow from './pages/NotificationWindow'
import { useNotificationAppearance } from './pages/useNotificationAppearance'
import './styles/notification-document.scss'

import { CustomAppearanceController } from './components/CustomAppearance'
function NotificationApp() {
  const ready = useNotificationAppearance()
  return ready ? <><CustomAppearanceController path="/notification-window"/><NotificationWindow/></> : null
}

createRoot(document.getElementById('app')!).render(<React.StrictMode><NotificationApp/></React.StrictMode>)
