import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, Heart, ScanLine, Sparkles, X, ZoomIn } from 'lucide-react'
import { useThemeStore } from '../stores/themeStore'
import type { InterfaceStyle } from '../utils/interfaceStyle'
import './SponsorPage.scss'

const presentations: Record<InterfaceStyle, { layout: string; code: string; title: string; accent: string; note: string }> = {
  moss: { layout: 'garden', code: 'A QUIET NOTE OF THANKS', title: '细小的喜欢，', accent: '长久的回响。', note: '谢谢你，让用心打磨的日常慢慢变好。' },
  sunset: { layout: 'golden', code: 'A LITTLE WARMTH GOES FAR', title: '留一点暖意，', accent: '给下一段旅程。', note: '谢谢你，让每一次打磨都有温度。' },
  coast: { layout: 'shore', code: 'KINDNESS COMES IN WAVES', title: '小小的心意，', accent: '也会泛起涟漪。', note: '感谢你的支持，让好用的日常缓缓靠岸。' },
  default: { layout: 'atelier', code: 'A LITTLE THANK YOU', title: '让好用的小事，', accent: '继续发生。', note: '谢谢你，愿意为 oOo 留下一份心意。' },
  'rhine-lab': { layout: 'dossier', code: 'SUPPORT / PROJECT oOo', title: '让每一份记录，', accent: '拥有下一章。', note: '一份支持，是这项小小研究继续向前的能量。' },
  silicon: { layout: 'capsule', code: 'MADE BETTER, TOGETHER', title: '给灵感，', accent: '加一点甜。', note: '你的心意，让这个小小工作室多一点光。' },
  gravity: { layout: 'orbit', code: 'A SIGNAL FROM YOU', title: '微小的支持，', accent: '也有引力。', note: '让这颗收藏记忆的小星球，继续转动。' },
  lens: { layout: 'prism', code: 'A CLEAR LITTLE KINDNESS', title: '一份心意，', accent: '清晰可见。', note: '感谢你，让日常的工具多一点温度。' },
  lattice: { layout: 'blueprint', code: 'CONNECTION / 001', title: '连接一份善意，', accent: '点亮下一步。', note: '每一个小小的支持，都成为新的坐标。' },
  overture: { layout: 'journal', code: 'THE oOo JOURNAL / PATRONS', title: '故事未完，', accent: '谢谢有你。', note: '为这本关于日常的私人刊物，添上温柔的一页。' },
  'internal-beyond': { layout: 'mist', code: 'A LIGHT BEYOND THE MIST', title: '雾光之外，', accent: '有你的回响。', note: '谢谢你，让藏在日常里的小小想法继续生长。' },
  orbital: { layout: 'constellation', code: 'A NEW POINT OF LIGHT', title: '为下一颗星，', accent: '留一点光。', note: '你的支持，是这片记忆星图中温柔的坐标。' },
  nocturne: { layout: 'terminal', code: 'oOo / CONTINUING THE WORK', title: '用心的工具，', accent: '值得慢慢打磨。', note: '谢谢你的支持，让下一次改进继续发生。' },
  monograph: { layout: 'index', code: '001 — A NOTE OF THANKS', title: '简单的支持，', accent: '长久的回响。', note: '把复杂留给打磨，把好用留给日常。' },
  'liquid-glass': { layout: 'rose', code: 'A LITTLE LOVE, IN BLOOM', title: '把一点喜欢，', accent: '留在这里。', note: '谢谢你的心意，让这个小世界继续温柔生长。' },
}

const qrSource = './assets/sponsor/wechat-support.png'

export default function SponsorPage() {
  const style = useThemeStore(state => state.interfaceStyle)
  const presentation = presentations[style] || presentations.default
  const dialog = useRef<HTMLDialogElement>(null)
  return <div className={`sponsor-page sponsor-${presentation.layout}`} data-sponsor-layout={presentation.layout}>
    <header className="sponsor-heading"><span>oOo <i/> 一份心意</span><Link to="/home">回到首页<ArrowUpRight size={15}/></Link></header>
    <section className="sponsor-scene" aria-labelledby="sponsor-title">
      <div className="sponsor-story">
        <span className="sponsor-eyebrow">{presentation.code}</span>
        <h1 id="sponsor-title">{presentation.title}<br/><em>{presentation.accent}</em></h1>
        <p>{presentation.note}</p>
        <div className="sponsor-art" aria-hidden="true"><i/><i/><i/><span>oOo</span><Heart size={25}/></div>
        <div className="sponsor-signature"><span>由细节，慢慢变好。</span><small>BUILT WITH CARE · SUPPORTED BY YOU</small></div>
      </div>
      <div className="sponsor-card">
        <div className="sponsor-card-top"><span><Heart size={16}/>支持 oOo</span><small>THANK YOU</small></div>
        <div className="sponsor-qr-frame"><img src={qrSource} width={248} height={240} alt="微信赞助二维码" draggable={false}/></div>
        <div className="sponsor-scan-label"><ScanLine size={17}/><span>使用微信扫一扫</span></div>
        <p className="sponsor-card-note">每一份支持，都心怀感谢。</p>
        <button className="sponsor-enlarge" type="button" onClick={()=>dialog.current?.showModal()}><ZoomIn size={16}/>放大二维码</button>
      </div>
    </section>
    <footer className="sponsor-footer"><span><Sparkles size={16}/>谢谢你，让 oOo 更好一点。</span><span>自愿赞助 · 随心支持</span></footer>
    <dialog className="sponsor-zoom" ref={dialog} aria-label="赞助二维码" onClick={event=>{if(event.target===event.currentTarget)dialog.current?.close()}}>
      <div className="sponsor-zoom-content"><button type="button" aria-label="关闭二维码" onClick={()=>dialog.current?.close()}><X size={20}/></button><span>支持 oOo</span><div className="sponsor-qr-frame"><img src={qrSource} width={360} height={348} alt="放大的微信赞助二维码" draggable={false}/></div><p>使用微信扫一扫 · 感谢你的心意</p></div>
    </dialog>
  </div>
}
