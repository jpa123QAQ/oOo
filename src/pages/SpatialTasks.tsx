import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, ArrowLeft, ArrowRight, Search } from 'lucide-react'
import { archiveCategories } from '../utils/taskArchive'
import FunctionIcon from '../components/FunctionIcon'
import OrbitalField from '../components/OrbitalField'
import './SpatialTasks.scss'

const all=archiveCategories.flatMap((g,group)=>g.tasks.map(task=>({...task,group})))
export default function SpatialTasks() {
  const navigate=useNavigate(),[group,setGroup]=useState(-1),[query,setQuery]=useState(''),[selected,setSelected]=useState(()=>{try{return sessionStorage.getItem('weflow-task-archive')||'chat'}catch{return 'chat'}})
  const drag=useRef<number|null>(null)
  const items=useMemo(()=>all.filter(task=>(group<0||task.group===group)&&`${task.title} ${task.english} ${task.note}`.toLowerCase().includes(query.toLowerCase())),[group,query])
  const index=Math.max(0,items.findIndex(task=>task.id===selected)),task=items[index]
  useEffect(()=>{if(task){try{sessionStorage.setItem('weflow-task-archive',task.id)}catch{/* Optional storage. */}}},[task?.id])
  const step=(amount:number)=>{if(items.length)setSelected(items[(index+amount+items.length)%items.length].id)}
  return <section className="spatial-tasks task-selector" tabIndex={0} aria-label="空间任务选择" data-selected-task={task?.id} onKeyDown={e=>{if((e.target as HTMLElement).closest('input,button')||e.altKey||e.ctrlKey||e.metaKey)return;if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}else if(e.key==='Enter'&&task)navigate(task.route)}}>
    <header className="spatial-heading"><div><span className="studio-kicker">oOo / YOUR NEXT CHAPTER</span><h1>给下一刻，<br/><em>一个新的入口。</em></h1></div><label className="spatial-search"><Search size={16}/><input aria-label="查找任务" placeholder="你想做些什么？" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌕</kbd></label></header>
    <nav className="spatial-categories" aria-label="任务分类"><button aria-pressed={group===-1} onClick={()=>setGroup(-1)}>所有任务<span>{all.length}</span></button>{archiveCategories.map((g,i)=><button key={g.id} aria-pressed={group===i} onClick={()=>setGroup(i)}>{g.title}</button>)}</nav>
    {task?<div className="spatial-workspace">
      <div className="spatial-stage" onPointerDown={e=>{if(e.target===e.currentTarget){drag.current=e.clientX;try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* Pointer may have already ended. */}}}} onPointerUp={e=>{if(drag.current!==null){const distance=e.clientX-drag.current;if(Math.abs(distance)>35)step(distance>0?-1:1);drag.current=null}}} onPointerCancel={()=>{drag.current=null}}>
        <OrbitalField/>
        <div className="spatial-deck">{items.map((item,i)=>{let offset=(i-index+items.length)%items.length;if(offset>items.length/2)offset-=items.length;if(Math.abs(offset)>2)return null;return <button key={item.id} className={`spatial-card ${i===index?'selected':''}`} style={{'--offset':offset,'--distance':Math.abs(offset)} as CSSProperties} aria-pressed={i===index} aria-label={`选择${item.title}`} onClick={()=>setSelected(item.id)} onDoubleClick={()=>navigate(item.route)}><span className="spatial-card-id">oOo / {String(all.indexOf(item)+1).padStart(2,'0')}</span><FunctionIcon className="task-art" id={item.id} size={58}/><small>{item.english}</small><strong>{item.title}</strong><span className="spatial-card-bottom">LOCAL & PERSONAL<ArrowUpRight size={16}/></span></button>})}</div>
        <div className="spatial-stepper"><button aria-label="上一份档案" onClick={()=>step(-1)}><ArrowLeft size={17}/></button><span>{String(index+1).padStart(2,'0')}<i> / {String(items.length).padStart(2,'0')}</i></span><button aria-label="下一份档案" onClick={()=>step(1)}><ArrowRight size={17}/></button></div>
      </div>
      <article className="spatial-detail" key={task.id}><span className="studio-kicker">{archiveCategories[task.group].english}</span><h2>{task.title}</h2><p>{task.description}</p><div className="spatial-detail-note"><span>这一份，关于</span><strong>{task.note}</strong></div><button className="task-open" data-route={task.route} onClick={()=>navigate(task.route)}>进入{task.title}<ArrowUpRight size={20}/></button><footer>← → 选择任务　·　Enter 进入<br/>也可以拖动卡片旁的留白切换</footer></article>
    </div>:<div className="spatial-empty" role="status">没有找到匹配的任务。<button onClick={()=>{setQuery('');setGroup(-1)}}>查看所有任务</button></div>}
    <footer className="spatial-footer"><span>THOUGHTFULLY CONNECTED.</span><span>把每一次记录，放在喜欢的位置。</span></footer>
  </section>
}
