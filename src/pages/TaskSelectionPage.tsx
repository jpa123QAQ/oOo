import { useEffect, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowUpRight, ChevronLeft, ChevronRight, ChevronUp, ChevronDown, Search } from 'lucide-react'
import { archiveCategories, findArchiveTask, wrapArchiveIndex } from '../utils/taskArchive'
import FunctionIcon from '../components/FunctionIcon'
import './TaskSelectionPage.scss'
import { useThemeStore } from '../stores/themeStore'
import SpatialTasks from './SpatialTasks'

function ArchiveTaskSelectionPage() {
  const navigate=useNavigate()
  const [selection,setSelection]=useState(()=>{try{return findArchiveTask(sessionStorage.getItem('weflow-task-archive'))}catch{return findArchiveTask(null)}})
  const [query,setQuery]=useState('')
  const [keyboardSelection,setKeyboardSelection]=useState(false)
  const category=archiveCategories[selection.category], task=category.tasks[selection.task]
  useEffect(()=>{try{sessionStorage.setItem('weflow-task-archive',task.id)}catch{/* Storage is optional. */}},[task.id])
  const selectCategory=(index:number)=>setSelection(current=>({category:wrapArchiveIndex(index,archiveCategories.length),task:Math.min(current.task,archiveCategories[wrapArchiveIndex(index,archiveCategories.length)].tasks.length-1)}))
  const stepTask=(direction:number)=>setSelection(current=>({...current,task:wrapArchiveIndex(current.task+direction,archiveCategories[current.category].tasks.length)}))
  const handleKey=(event:KeyboardEvent<HTMLDivElement>)=>{
    if((event.target as HTMLElement).closest('input,textarea,select')||event.ctrlKey||event.altKey||event.metaKey)return
    if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
      event.preventDefault()
      setKeyboardSelection(true)
      event.currentTarget.focus()
      if(event.key==='ArrowLeft'||event.key==='ArrowRight')selectCategory(selection.category+(event.key==='ArrowLeft'?-1:1))
      else stepTask(event.key==='ArrowUp'?-1:1)
    } else if(event.key==='Enter'&&event.target===event.currentTarget){event.preventDefault();navigate(task.route)}
  }
  const results=query.trim()?archiveCategories.flatMap((group,ci)=>group.tasks.map((item,ti)=>({item,ci,ti}))).filter(({item})=>`${item.title} ${item.english} ${item.note}`.toLowerCase().includes(query.trim().toLowerCase())):[]
  return <div className="task-selector" tabIndex={0} onKeyDown={handleKey} onPointerDownCapture={()=>setKeyboardSelection(false)} data-keyboard={keyboardSelection} aria-label="任务档案选择" data-selected-task={task.id}>
    <header className="task-selector-header"><div><span className="task-eyebrow">WORKSPACE / TASK ARCHIVE</span><h1>选择下一份<span>记忆档案。</span></h1><p>挑选一份任务，让记录以新的方式展开。</p></div>
      <label className="task-search"><Search size={16}/><input aria-label="查找任务" placeholder="查找任务…" value={query} onChange={e=>setQuery(e.target.value)}/><kbd>⌕</kbd></label>
    </header>
    {query.trim() ? <section className="task-search-results" aria-label="任务搜索结果">
      <button className="task-search-back" onClick={()=>setQuery('')}>← 返回档案阵列</button>
      {results.length?results.map(({item,ci,ti})=><button key={item.id} className="task-search-result" onClick={()=>{setSelection({category:ci,task:ti});setQuery('')}}><span>{archiveCategories[ci].title}</span><strong>{item.title}</strong><small>{item.note}</small><ArrowUpRight size={18}/></button>):<p role="status">没有找到匹配的任务，试试“媒体”或“报告”。</p>}
    </section> : <>
      <div className="task-categories" aria-label="档案分类">{archiveCategories.map((group,index)=><button key={group.id} className={index===selection.category?'selected':''} aria-pressed={index===selection.category} onClick={()=>selectCategory(index)}><small>0{index+1}</small>{group.title}<span>{group.tasks.length}</span></button>)}</div>
      <div className="task-explorer">
        <div className="task-archive-stage" aria-label="可选择的档案卡片"><div className="archive-orbit" aria-hidden="true"/><div className="archive-stars" aria-hidden="true"/>
          {archiveCategories.map((group,ci)=>{
            const delta=wrapArchiveIndex(ci-selection.category+2,archiveCategories.length)-2
            return <div className={`task-archive-lane ${delta===0?'front-lane':''}`} key={group.id} style={{'--lane':delta,'--spread':Math.abs(delta)} as CSSProperties}>
              {group.tasks.map((item,ti)=>{
                const row=wrapArchiveIndex(ti-(ci===selection.category?selection.task:0),group.tasks.length)
                const selected=ci===selection.category&&ti===selection.task
                return <button key={item.id} type="button" className={`task-archive-card ${selected?'selected':''}`} style={{'--row':row,'--depth':group.tasks.length-row} as CSSProperties} data-task-id={item.id} aria-label={`选择${item.title}`} aria-pressed={selected} onClick={()=>setSelection({category:ci,task:ti})}>
                  <span className="task-card-rim"/><span className="task-card-top"><b>oOo / {String(ci+1).padStart(2,'0')}</b><span>ARCHIVE</span></span><FunctionIcon id={item.id} className="task-art"/><span className="task-card-label"><small>NO.{String(ci*10+ti+1).padStart(3,'0')}</small><strong>{item.title}</strong><i>{item.english}</i></span><span className="task-card-seal"><span>oOo</span><span>LOCAL COLLECTION</span></span>
                </button>
              })}
            </div>
          })}
          <div className="task-stage-caption" aria-hidden="true"><span>COLUMN {String(selection.category+1).padStart(2,'0')} / 05</span><span>INFORMATION · COLLECTION</span></div>
        </div>
        <section className="task-detail" aria-live="polite" aria-atomic="true"><div className="task-detail-kicker"><span>FILE / {String(selection.category*10+selection.task+1).padStart(3,'0')}</span><span>{category.english}</span></div><h2 key={task.id}>{task.english}</h2><div className="task-detail-name"><h3>{task.title}</h3><span>{category.title}</span></div><p className="task-detail-description">{task.description}</p><div className="task-detail-note"><span>任务内容</span><strong>{task.note}</strong></div>
          <button className="task-open" data-route={task.route} onClick={()=>navigate(task.route)}><span>打开这份档案<small>ACCESS FILE</small></span><ArrowUpRight size={23}/></button>
          <div className="task-record-nav"><span>档案 {String(selection.task+1).padStart(2,'0')} <i>/ {String(category.tasks.length).padStart(2,'0')}</i></span><div><button aria-label="上一份档案" onClick={()=>stepTask(-1)}><ChevronUp size={17}/></button><button aria-label="下一份档案" onClick={()=>stepTask(1)}><ChevronDown size={17}/></button></div></div>
        </section>
      </div>
      <footer className="task-selector-footer"><div><button aria-label="上一分类" onClick={()=>selectCategory(selection.category-1)}><ChevronLeft size={17}/></button><span>{category.title}</span><button aria-label="下一分类" onClick={()=>selectCategory(selection.category+1)}><ChevronRight size={17}/></button></div><span><kbd>←</kbd><kbd>→</kbd> 分类　<kbd>↑</kbd><kbd>↓</kbd> 档案　<kbd>Enter</kbd> 打开</span></footer>
    </>}
  </div>
}

export default function TaskSelectionPage() {
  const style = useThemeStore(s => s.interfaceStyle)
  const [mode, setMode] = useState<'space' | 'archive' | null>(null)
  const chosen = mode ?? (style === 'rhine-lab' ? 'archive' : 'space')
  return <>
    <div className="task-view-switch" role="group" aria-label="任务视图">
      <button aria-pressed={chosen === 'space'} onClick={() => setMode('space')}>空间视图</button>
      <button aria-pressed={chosen === 'archive'} onClick={() => setMode('archive')}>档案视图</button>
    </div>
    {chosen === 'archive' ? <ArchiveTaskSelectionPage/> : <SpatialTasks/>}
  </>
}
