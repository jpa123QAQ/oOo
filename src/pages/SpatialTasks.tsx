import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, ArrowLeft, ArrowRight, Search, X } from 'lucide-react'
import { archiveCategories } from '../utils/taskArchive'
import FunctionIcon from '../components/FunctionIcon'
import OrbitalField from '../components/OrbitalField'
import './SpatialTasks.scss'

const all=archiveCategories.flatMap((g,group)=>g.tasks.map(task=>({...task,group})))
export default function SpatialTasks() {
  const navigate=useNavigate(),[group,setGroup]=useState(-1),[query,setQuery]=useState(''),[selected,setSelected]=useState(()=>{try{return sessionStorage.getItem('weflow-task-archive')||'chat'}catch{return 'chat'}})
  const searchInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.target instanceof HTMLElement && (event.target.isContentEditable || event.target.closest('input, textarea, select'))) return
      if (document.querySelector('[role="dialog"], dialog[open], .settings-modal-overlay') || !searchInput.current?.getClientRects().length) return
      event.preventDefault()
      searchInput.current.focus()
    }
    document.addEventListener('keydown', openSearch)
    return () => document.removeEventListener('keydown', openSearch)
  }, [])
  const drag=useRef<number|null>(null)
  const items=useMemo(()=>all.filter(task=>(group<0||task.group===group)&&`${task.title} ${task.english} ${task.note}`.toLowerCase().includes(query.trim().toLowerCase())),[group,query])
  const index=Math.max(0,items.findIndex(task=>task.id===selected)),task=items[index]
  useEffect(()=>{if(task){try{sessionStorage.setItem('weflow-task-archive',task.id)}catch{/* Optional storage. */}}},[task?.id])
  const step=(amount:number)=>{if(items.length)setSelected(items[(index+amount+items.length)%items.length].id)}
  return <section className="spatial-tasks task-selector" tabIndex={0} aria-label="空间任务选择" data-selected-task={task?.id} onKeyDown={e=>{if((e.target as HTMLElement).closest('input,button')||e.altKey||e.ctrlKey||e.metaKey)return;if(['ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();step(e.key==='ArrowLeft'?-1:1)}else if(e.key==='Enter'&&task)navigate(task.route)}}>
    <header className="spatial-heading">
      <div><span className="studio-kicker">TASK LIBRARY</span><h1>任务选择</h1></div>
      <div className="spatial-search">
        <Search size={16} aria-hidden="true" />
        <input ref={searchInput} aria-label="查找任务" placeholder="搜索任务或关键词" value={query}
          onChange={e => setQuery(e.target.value)} onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') setQuery('')
            if (e.key === 'Enter' && task) navigate(task.route)
          }} />
        {query ? <button type="button" aria-label="清空搜索" onClick={() => { setQuery(''); searchInput.current?.focus() }}><X size={15}/></button> : <kbd aria-hidden="true">/</kbd>}
      </div>
    </header>
    <nav className="spatial-categories" aria-label="任务分类"><button aria-pressed={group===-1} onClick={()=>setGroup(-1)}>所有任务<span>{all.length}</span></button>{archiveCategories.map((g,i)=><button key={g.id} aria-pressed={group===i} onClick={()=>setGroup(i)}>{g.title}</button>)}</nav>
    {task?<div className="spatial-workspace">
      <div className="spatial-stage" onPointerDown={e=>{if(e.target===e.currentTarget){drag.current=e.clientX;try{e.currentTarget.setPointerCapture(e.pointerId)}catch{/* Pointer may have already ended. */}}}} onPointerUp={e=>{if(drag.current!==null){const distance=e.clientX-drag.current;if(Math.abs(distance)>35)step(distance>0?-1:1);drag.current=null}}} onPointerCancel={()=>{drag.current=null}}>
        <OrbitalField/>
        <div className="spatial-deck">{items.map((item,i)=>{let offset=(i-index+items.length)%items.length;if(offset>items.length/2)offset-=items.length;if(Math.abs(offset)>2)return null;return <button key={item.id} data-depth={Math.abs(offset)} data-side={offset > 0 ? 'right' : offset < 0 ? 'left' : 'center'} className={`spatial-card ${i===index?'selected':''}`} style={{'--offset':offset,'--distance':Math.abs(offset)} as CSSProperties} aria-pressed={i===index} aria-label={`选择${item.title}`} onClick={()=>setSelected(item.id)} onDoubleClick={()=>navigate(item.route)}><span className="spatial-card-id">oOo / {String(all.indexOf(item)+1).padStart(2,'0')}</span><FunctionIcon className="task-art" id={item.id} size={58}/><small>{item.english}</small><strong>{item.title}</strong><span className="spatial-card-bottom">{archiveCategories[item.group].title}<ArrowUpRight size={16}/></span></button>})}</div>
        <div className="spatial-stepper"><button aria-label="上一份档案" onClick={()=>step(-1)}><ArrowLeft size={17}/></button><span>{String(index+1).padStart(2,'0')}<i> / {String(items.length).padStart(2,'0')}</i></span><button aria-label="下一份档案" onClick={()=>step(1)}><ArrowRight size={17}/></button></div>
      </div>
      <article className="spatial-detail" key={task.id} aria-live="polite"><span className="studio-kicker">{archiveCategories[task.group].english}</span><h2>{task.title}</h2><p>{task.description}</p><div className="spatial-detail-note"><strong>{task.note}</strong></div><button className="task-open" data-route={task.route} onClick={()=>navigate(task.route)}>进入{task.title}<ArrowUpRight size={20}/></button><footer><kbd>←</kbd> <kbd>→</kbd> 切换　 <kbd>Enter</kbd> 打开</footer></article>
    </div>:<div className="spatial-empty" role="status">没有找到匹配的任务。<button onClick={()=>{setQuery('');setGroup(-1)}}>查看所有任务</button></div>}

  </section>
}
