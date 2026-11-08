import { useNavigate } from 'react-router-dom'
import { useEffect, useState } from 'react'
import { ArrowUpRight, MessageSquare, Images, ChartNoAxesCombined, Sparkles, HardDrive, SlidersHorizontal } from 'lucide-react'
import { interfaceStyles } from '../utils/interfaceStyle'
import './ProductIntroduction.scss'

export default function ProductIntroduction(){
 const navigate=useNavigate()
 const [version,setVersion]=useState('')
 useEffect(()=>{void window.electronAPI.app.getVersion().then(setVersion).catch(()=>{})},[])
 return <div className="tab-content product-intro" aria-label="oOo 软件介绍">
  <header className="product-intro-hero"><img src="./ooo-mark.svg" alt="oOo"/><span className="product-intro-edition">oOo / PERSONAL MEMORY STUDIO</span><h1>把日常，<br/><em>留在自己的空间。</em></h1><p>对话、影像、关系与灵感。<br/>轻盈地整理，慢慢地发现。</p><span className="product-intro-version">oOo {version} · Windows</span></header>
  <section className="product-intro-features" aria-label="软件功能">{[{icon:MessageSquare,title:'重新阅读对话',text:'查找消息，沿着时间回到熟悉的片刻。',route:'/chat'},{icon:Images,title:'收藏生活影像',text:'按联系人与时间，浏览本地图片和视频。',route:'/resources'},{icon:ChartNoAxesCombined,title:'看见交流的轨迹',text:'用分析、足迹与年度报告，回望一路走来的故事。',route:'/analytics'},{icon:Sparkles,title:'让想法慢慢清晰',text:'连接你选择的模型，把灵感接成下一步。',route:'/ai'}].map(({icon:Icon,title,text,route})=><button type="button" key={route} onClick={()=>navigate(route)}><Icon size={22}/><h2>{title}</h2><p>{text}</p><ArrowUpRight size={16}/></button>)}</section>
  <section className="product-intro-principles"><div><HardDrive size={18}/><strong>你的记录，留在本机。</strong><p>聊天数据与本地分析默认在这台电脑处理。备份、导出和删除由你决定。</p></div><div><SlidersHorizontal size={18}/><strong>你的空间，由你选择。</strong><p>{interfaceStyles.length} 种风格、空间任务与独立助手界面；玻璃、明暗与动态适应你的偏好。</p></div></section>
  <div className="product-intro-styles" aria-label="可选风格">{interfaceStyles.map(style=><span key={style.id}>{style.name}</span>)}</div>
  <p className="product-intro-privacy">AI 功能由你启用。使用时，相关文本会直接发送给你配置的模型服务商。</p>
  <details className="product-intro-credits"><summary>开源致谢与许可证</summary><p>oOo 基于 WeFlow，由上游作者 cc 创作的代码与原许可证继续保留。向 ThreeUI、Liquid Glass 及相关开源组件的创作者致谢。</p><button type="button" onClick={()=>void window.electronAPI.shell.openExternal('https://github.com/hicccc77/WeFlow')}>查看上游项目<ArrowUpRight size={12}/></button><button type="button" onClick={()=>void window.electronAPI.window.openAgreementWindow()}>使用说明与协议<ArrowUpRight size={12}/></button></details>
 </div>
}
