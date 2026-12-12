import { useState, type CSSProperties } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowUpRight, ArrowRight } from 'lucide-react'
import { archiveCategories } from '../utils/taskArchive'
import type { InterfaceStyle } from '../utils/interfaceStyle'
import FunctionIcon from '../components/FunctionIcon'
import './StartExperience.scss'

const tasks=archiveCategories.flatMap(group=>group.tasks)
const featured=['chat','gallery','annual','analytics','export','assistant'].map(id=>tasks.find(task=>task.id===id)!)
type StartStyle=Exclude<InterfaceStyle,'default'|'rhine-lab'|'orbital'|'nocturne'|'monograph'|'liquid-glass'|'moss'|'sunset'|'coast'>
export default function StartExperience({style}:{style:StartStyle}) {
 const navigate=useNavigate(),[planet,setPlanet]=useState(0)
 const selected=featured[planet]
 const all=<Link className="start-all" to="/tasks">全部任务档案<ArrowUpRight size={15}/></Link>
 const links=(className:string)=>featured.map((task,index)=><Link key={task.id} to={task.route} className={className}><FunctionIcon id={task.id}/><span><small>0{index+1} / {task.english}</small><strong>{task.title}</strong></span><ArrowUpRight size={16}/></Link>)
 return <div className={`unique-start start-${style}`} data-start-layout={style}>
  {style==='silicon'?<>
   <header className="silicon-welcome"><div><span className="start-eyebrow">YOUR LITTLE CREATIVE SPACE</span><h1>把日常，<br/><em>放进灵感里。</em></h1><p>今天，从你最想做的一件小事开始。</p>{all}</div><div className="silicon-sculpture" aria-hidden="true">{[0,1,2,3,4].map(i=><i key={i} style={{'--piece':i} as CSSProperties}/>)}</div></header>
   <section className="silicon-action-grid" aria-label="常用任务">{links('silicon-action')}</section>
   <footer className="start-footnote"><span>oOo / SILICON STUDIO</span><span>小小记录，也有自己的光。</span></footer>
  </>:style==='gravity'?<>
   <header className="gravity-heading"><span className="start-eyebrow">OBSERVATORY / 06 DESTINATIONS</span>{all}</header>
   <div className="gravity-observatory"><div className="gravity-planet-system"><div className="gravity-central" aria-hidden="true"><div/><span>oOo</span></div><div className="gravity-path p1"/><div className="gravity-path p2"/>{featured.map((task,index)=><button key={task.id} className={`gravity-planet p-${index} ${planet===index?'selected':''}`} aria-label={`选择${task.title}`} aria-pressed={planet===index} onClick={()=>setPlanet(index)}><FunctionIcon id={task.id}/><span>{task.title}</span><small>0{index+1}</small></button>)}</div>
    <section className="gravity-destination" aria-live="polite"><span className="start-eyebrow">DESTINATION / 0{planet+1}</span><h1>沿着记录，<br/>找到你的<em>引力。</em></h1><div><FunctionIcon id={selected.id}/><h2>{selected.title}</h2></div><p>{selected.description}</p><button onClick={()=>navigate(selected.route)}>开始观测<ArrowRight size={20}/></button></section></div>
   <footer className="start-footnote"><span>LOCAL OBSERVATORY</span><span>每一段关系，都有自己的轨道。</span></footer>
  </>:style==='lens'?<>
   <header className="lens-heading"><div><span className="start-eyebrow">A CLEARER LITTLE WORKSPACE</span><h1>清透一点，<br/>离记忆更近一点。</h1></div>{all}</header>
   <section className="lens-board"><div className="lens-light-lobe l1"/><div className="lens-light-lobe l2"/><Link to="/chat" className="start-lens-pane lens-main"><FunctionIcon id="chat" size={48}/><span>01 / CONVERSATIONS</span><h2>聊过的，<br/>都在这里。</h2><p>打开对话档案<ArrowUpRight size={18}/></p></Link><div className="lens-side"><Link to="/resources" className="start-lens-pane"><FunctionIcon id="gallery" size={32}/><h3>光影收藏</h3><span>浏览图片与视频<ArrowUpRight size={15}/></span></Link><Link to="/annual-report" className="start-lens-pane"><FunctionIcon id="annual" size={32}/><h3>时光切片</h3><span>回看这一年的故事<ArrowUpRight size={15}/></span></Link></div></section>
   <div className="lens-pills">{featured.slice(3).map(task=><Link key={task.id} to={task.route}><FunctionIcon id={task.id} size={17}/>{task.title}<ArrowUpRight size={13}/></Link>)}</div>
  </>:style==='lattice'?<>
   <header className="lattice-heading"><div><span className="start-eyebrow">INDEX / YOUR PERSONAL CONSTELLATION</span><h1>任务坐标<span>000—006</span></h1><p>在记录的点阵里，定位下一步。</p></div>{all}</header>
   <div className="lattice-coordinate"><span>X / MEMORY</span><span>Y / DISCOVERY</span></div><section className="lattice-start-grid" aria-label="任务坐标">{featured.map((task,index)=><Link key={task.id} to={task.route}><small>[ 0{Math.floor(index/3)+1} , 0{index%3+1} ]</small><div><FunctionIcon id={task.id} size={34}/><span>{String(index+1).padStart(2,'0')}</span></div><h2>{task.title}</h2><p>{task.english}</p><ArrowUpRight size={20}/></Link>)}</section>
   <footer className="start-footnote"><span>POINT · SET · CONNECTION</span><span>每个点，连接一份记忆。</span></footer>
  </>:style==='internal-beyond'?<>
   <div className="beyond-atmosphere" aria-hidden="true"><svg viewBox="0 0 600 500">{[0,1,2,3,4].map(index=><g key={index} transform={`translate(${80+index*92} ${75+(index%3)*130}) rotate(${index*17-30}) scale(${.6+index*.09})`}><path d="M0 0C-65-72-90-20-23 24C-79 9-66 72 0 12C66 72 79 9 23 24C90-20 65-72 0 0Z"/><path d="M0-5V30"/></g>)}</svg></div>
   <header className="beyond-top"><span>INTERNAL / BEYOND</span>{all}</header><section className="beyond-intro"><span>A PLACE OF WAKING IN THE MIST</span><h1>边界之外，<br/><em>记忆仍在。</em></h1><p>那些聊过的话、留下的光，<br/>都在这里，等待被重新阅读。</p><Link to="/tasks" className="beyond-enter">进入你的记忆空间<ArrowUpRight size={18}/></Link></section>
   <nav className="beyond-dock" aria-label="记忆空间入口">{featured.map(task=><Link key={task.id} to={task.route} title={task.title}><FunctionIcon id={task.id}/><span>{task.title}</span></Link>)}</nav><span className="beyond-signature">ALL MEMORIES ARE KEPT HERE / oOo</span>
  </>:<>
   <header className="overture-masthead"><span>THE oOo JOURNAL</span><span>私人档案 / PERSONAL COLLECTION</span><b>序曲</b></header>
   <section className="overture-cover"><div><span className="start-eyebrow">CHAPTER 01 / STORIES WORTH KEEPING</span><h1>生活的回声，<br/><em>未完待续。</em></h1><p>将聊天、影像与关系，编成属于自己的日常刊物。</p><Link to="/tasks">翻开你的档案<ArrowUpRight size={20}/></Link></div><div className="overture-art" aria-hidden="true"><i/><i/><i/><span>01<span>MEMORIES<br/>IN MOTION</span></span></div></section>
   <section className="overture-columns" aria-label="档案目录">{featured.slice(0,3).map((task,index)=><Link key={task.id} to={task.route}><span>0{index+1}</span><div><FunctionIcon id={task.id} size={21}/><h2>{task.title}</h2><p>{task.note}</p></div><ArrowUpRight size={18}/></Link>)}</section><footer className="overture-bottom">{featured.slice(3).map(task=><Link key={task.id} to={task.route}>{task.title} ↗</Link>)}{all}</footer>
  </>}
 </div>
}
