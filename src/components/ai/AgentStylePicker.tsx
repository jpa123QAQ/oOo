import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Monitor } from 'lucide-react'
import { interfaceStyles, type InterfaceStyle } from '../../utils/interfaceStyle'
import './AgentStylePicker.scss'

const colors:Record<InterfaceStyle,string>={moss:'#b9bbae',sunset:'#d4a18b',coast:'#a5c8d8',default:'#69808b','rhine-lab':'#95917b',silicon:'#c595c3',gravity:'#c0a06d',lens:'#a5bedf',lattice:'#6b9fae',overture:'#bc9682','internal-beyond':'#9eb6d6',orbital:'#a5a3d6',nocturne:'#62677c',monograph:'#8d8d8d','liquid-glass':'#dea5be'}
type Value=InterfaceStyle|'follow'
export default function AgentStylePicker({value,onChange}:{value:Value;onChange:(value:Value)=>void}){
 const [open,setOpen]=useState(false),[position,setPosition]=useState<CSSProperties>({})
 const trigger=useRef<HTMLButtonElement>(null),popup=useRef<HTMLDivElement>(null)
 const options=[{id:'follow' as Value,name:'跟随软件风格'},...interfaceStyles]
 useLayoutEffect(()=>{
  if(!open)return
  const button=trigger.current!,r=button.getBoundingClientRect(),computed=getComputedStyle(button)
  const style:Record<string,string>={};for(const key of ['--primary','--on-primary','--card-bg','--bg-primary','--text-primary','--text-secondary','--border-color'])style[key]=computed.getPropertyValue(key)
  setPosition({...style,left:Math.max(12,Math.min(r.right-326,innerWidth-338)),top:Math.min(r.bottom+9,Math.max(12,innerHeight-442)),width:Math.min(326,innerWidth-24)})
  const frame=requestAnimationFrame(()=>popup.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]')?.focus())
  const outside=(event:PointerEvent)=>{if(!popup.current?.contains(event.target as Node)&&!button.contains(event.target as Node))setOpen(false)}
  const close=()=>setOpen(false)
  document.addEventListener('pointerdown',outside);window.addEventListener('resize',close)
  return()=>{cancelAnimationFrame(frame);document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',close)}
 },[open])
 const choose=(next:Value)=>{onChange(next);setOpen(false);trigger.current?.focus()}
 return <div className="agent-style-picker"><button ref={trigger} type="button" className="agent-style-trigger" aria-label="助手界面风格" aria-haspopup="listbox" aria-expanded={open} onClick={()=>setOpen(v=>!v)}><span className="agent-style-dot" style={{background:value==='follow'?'var(--primary)':colors[value]}}/><span><small>界面</small><strong>{options.find(option=>option.id===value)?.name}</strong></span><ChevronDown size={13}/></button>
  {open&&createPortal(<div ref={popup} className="agent-style-popover" role="listbox" aria-label="选择助手界面风格" style={position} onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();setOpen(false);trigger.current?.focus();return}const buttons=Array.from(popup.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')||[]),index=buttons.indexOf(document.activeElement as HTMLButtonElement);if(['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?0:event.key==='End'?buttons.length-1:(index+(['ArrowUp','ArrowLeft'].includes(event.key)?-1:1)+buttons.length)%buttons.length;buttons[next]?.focus()}else if(event.key==='Tab')setOpen(false)}}><header><strong>让助手，有你的样子。</strong><span>随时切换，内容会保留</span></header><div className="agent-style-options">{options.map(option=><button type="button" key={option.id} role="option" data-ai-style-option={option.id} aria-selected={value===option.id} className={option.id==='follow'?'follow':''} onClick={()=>choose(option.id)}>{option.id==='follow'?<Monitor size={15}/>:<i style={{background:colors[option.id as InterfaceStyle]}}/>}<span>{option.name}</span>{value===option.id&&<Check size={13}/>}</button>)}</div></div>,document.body)}
 </div>
}
