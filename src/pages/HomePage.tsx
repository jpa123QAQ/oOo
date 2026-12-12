import './HomePage.scss'
import { useThemeStore } from '../stores/themeStore'
import TaskSelectionPage from './TaskSelectionPage'
import StartExperience from './StartExperience'
import StudioHome from './StudioHome'
import NatureHome, { type NatureStyle } from './NatureHome'

function HomePage() {
  const style = useThemeStore(state => state.interfaceStyle)
  if (style === 'moss' || style === 'sunset' || style === 'coast') return <NatureHome style={style as NatureStyle}/>
  if (style === 'rhine-lab') return <div className="rhine-start-host" data-start-layout="rhine-lab"><TaskSelectionPage/></div>
  if (['default','orbital','nocturne','monograph','liquid-glass'].includes(style)) return <StudioHome style={style}/>
  return <StartExperience style={style as Exclude<typeof style,'default'|'rhine-lab'|'orbital'|'nocturne'|'monograph'|'liquid-glass'|'moss'|'sunset'|'coast'>}/>
}
export default HomePage
