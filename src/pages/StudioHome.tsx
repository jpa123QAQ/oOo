import EditionArt from '../components/EditionArt'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight, ArrowRight, Plus, Clock3 } from 'lucide-react'
import { useAppStore } from '../stores/appStore'
import StellarScene from '../components/StellarScene'
import './StellarHome.scss'
import OrbitalField from '../components/OrbitalField'
import FluidSurface from '../components/FluidSurface'
import FunctionIcon from '../components/FunctionIcon'
import { archiveCategories } from '../utils/taskArchive'
import type { InterfaceStyle } from '../utils/interfaceStyle'
import './StudioHome.scss'
import './HomeCompositions.scss'

const featured=['chat','gallery','annual','assistant'].map(id=>archiveCategories.flatMap(g=>g.tasks).find(task=>task.id===id)!)
const moodNames=['玫瑰','奶白','晨雾']

export default function StudioHome({style}:{style:InterfaceStyle}){
  const connected=useAppStore(s=>s.isDbConnected),[mood,setMood]=useState(0)
  const liquid=style==='liquid-glass',mono=style==='monograph',night=style==='nocturne',orbital=style==='orbital'
  return <div className={`studio-home studio-${style}`} data-start-layout={style} data-mood={mood}>
    <header className="studio-home-top">{style==='default' ? <strong className="workspace-name">我的空间</strong> : <Link to="/home" className="ooo-wordmark" aria-label="oOo 首页">o<span>O</span>o<i/></Link>}<div className={`studio-connection ${connected?'online':''}`}><i/>{connected?'本地档案已连接':'本地档案未连接'}</div>{liquid&&<nav className="liquid-moods" aria-label="玻璃背景">{moodNames.map((name,i)=><button key={name} aria-pressed={mood===i} onClick={()=>setMood(i)}>{name}</button>)}</nav>}<Link to="/settings">空间设置<ArrowUpRight size={13}/></Link></header>
    
    <section className="studio-home-hero"><div className="studio-hero-copy"><span className="studio-kicker">{mono?'A QUIETER PERSONAL WORKSPACE':night?'YOUR PERSONAL OPERATING SPACE':liquid?'LIGHT, IN A DIFFERENT FORM':orbital?'A CONSTELLATION OF YOUR OWN':'THE MEMORY ATLAS'}</span><h1>{mono?<>日常，<br/>值得好好收藏。</>:night?<>所有思绪，<br/><em>有序抵达。</em></>:liquid?<>让记忆，<br/><em>在光里流动。</em></>:orbital?<>每段对话，<br/><em>都有自己的轨道。</em></>:<>对话，<br/><em>不止于当下。</em></>}</h1><p>{style==='default' ? <>浏览、检索与导出微信聊天记录，<br/>让重要的消息回到原来的时间与上下文。</> : night ? '从一条消息出发，找到它的来龙去脉。' : mono ? '聊天、影像与年度回顾，按你的节奏翻阅。' : liquid ? '翻看聊过的天，重温分享过的照片。' : '在对话与影像之间，找到熟悉的那一天。'}</p><Link to={style === 'default' ? '/chat' : '/tasks'} className="studio-primary">{night?'打开任务控制台':mono?'翻开私人目录':liquid?'轻触，进入你的空间':orbital?'探索我的星序':'打开聊天记录'}<ArrowUpRight size={18}/></Link><span className="studio-hero-caption">{night?'LOCAL / PERSONAL ARCHIVE':mono?'VOLUME 01 · EVERYDAY ARCHIVE':'oOo / PERSONAL MEMORY STUDIO'}</span></div>
      {style==='default'?<StellarScene/>:<div className="studio-hero-art" aria-hidden="true">{mono?<div className="monograph-art"><EditionArt plate="print"/><b>oOo</b><span>YOUR LIFE,<br/>IN GOOD ORDER.</span></div>:liquid?<><div className="liquid-landscape"/><EditionArt plate="ink"/><FluidSurface className="liquid-home-object"><span>oOo</span><small>MEMORIES IN LIGHT</small></FluidSurface><i className="liquid-orb"/></>:night?<div className="nocturne-art"><div className="nocturne-grid"/><EditionArt plate="dawn"/><div className="nocturne-ring"/><span>01 — CONNECT<br/>02 — DISCOVER<br/>03 — REMEMBER</span><b>oOo</b></div>:<OrbitalField/>}</div>}
    </section>
    <section className="studio-launchpad" aria-label="常用任务"><div className="studio-section-title"><span>{night?'WORKSPACE / 04':mono?'目录 / CONTENTS':orbital?'选择下一颗星':liquid?'光里的四个入口':'常用功能'}</span><Link to="/tasks">全部任务<ArrowRight size={14}/></Link></div><div className="studio-shortcuts">{featured.map((task,i)=>{const card=<Link to={task.route} className="studio-shortcut"><span className="studio-shortcut-top"><FunctionIcon id={task.id} size={23}/><small>0{i+1}</small></span><h2>{task.title}</h2><p>{style==='default' ? task.note : task.description}</p><ArrowUpRight className="studio-shortcut-arrow" size={18}/></Link>;return liquid?<FluidSurface key={task.id}>{card}</FluidSurface>:<div key={task.id}>{card}</div>})}</div></section>
    <footer className="studio-home-footer"><span><Clock3 size={13}/>我的聊天档案</span><Link to="/footprint"><Plus size={13}/>查看我的足迹</Link></footer>
  </div>
}
