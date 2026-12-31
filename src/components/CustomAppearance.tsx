import { StudioColor, MotionLayer, storeStill, readStill, saveMotion, tidyWallpapers } from './StudioTools'
import { sections, info, groups, routeModule, ModuleScene, type ModuleId } from './studioModules'
import {createPortal} from 'react-dom'
import { useRef, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { ArrowLeftRight, PanelRightClose, Check, ChartNoAxesColumn, Image as ImageIcon, MessageCircle, Send, Sparkles, Sun, Moon, LayoutGrid, Maximize2, Minimize2, Palette, RotateCcw, ChevronDown, Plus, Copy, Trash2, Download, Upload } from 'lucide-react'
import './CustomAppearance.scss'
import './StudioTools.scss'

const storageKey = 'ooo.appearance.1'
const palettes = {
  light: { accent:'#4764a1', page:'#eff3fa', surface:'#ffffff', rail:'#e3eaf5', sent:'#425c92', received:'#ffffff',mid:'#d4ddfa',end:'#edd5e7' },
  dark: { accent:'#abcaff', page:'#101523', surface:'#1c2436', rail:'#141b2c', sent:'#375896', received:'#27334d',mid:'#253552',end:'#503447' }
}
type Mode = keyof typeof palettes
const colors = {accent:'强调色',page:'背景',surface:'面板',rail:'侧边栏',sent:'我的气泡',received:'对方气泡',mid:'渐变中间色',end:'渐变尾色'}
const fonts = {system:'系统默认',sans:'微软雅黑',serif:'宋体',mono:'等宽'}
const faces = {system:'system-ui, sans-serif', sans:'"Microsoft YaHei UI", sans-serif',serif:'"Noto Serif SC", SimSun, serif',mono:'Consolas, monospace'}
const textures = {plain:'纯色',halo:'柔光',dots:'微点',sky:'星空',galaxy:'星系',gradient:'三色渐变',photo:'我的壁纸'}
const ranges = {
  chatAlpha:['聊天底色不透明度',0,100,0], artAlpha:['背景不透明度',0,100,100],
  control:['按钮圆角',0,24,12], uiSize:['界面字号',12,18,14], gap:['卡片间距',6,24,12],
  fade:['面板模糊',0,26,0], row:['列表留白',4,16,9],
  radius:['面板圆角',0,32,16], bubble:['气泡圆角',0,32,18], size:['聊天字号',12,24,15],
  space:['气泡内距',5,18,10], width:['气泡宽度',50,95,72], opacity:['面板不透明度',60,100,92],
  border:['边线强度',0,45,13], shadow:['阴影浓度',0,35,8], density:['导航间距',0,12,3],
  angle:['渐变角度',0,360,130], midpoint:['色彩分界',5,95,50], veil:['背景遮罩',0,95,48],
  offset:['壁纸位置',0,100,50], leading:['文字行高',120,220,165], tracking:['字间距',0,5,0],
  avatar:['头像圆角',0,50,28], weight:['字重',300,800,400], railWidth:['导航栏宽度',174,258,200]
} as const
type Range = keyof typeof ranges
type BaseStyle = Record<Range,number> & typeof palettes & {font:keyof typeof fonts; texture:keyof typeof textures; name:string; photo:string; cover:string; tail:boolean; flat:boolean}
type Override = Partial<Omit<BaseStyle,Mode|'name'|'cover'>> & Partial<Record<Mode,Partial<typeof palettes.light>>>
type Profile = BaseStyle & {modules?:Partial<Record<ModuleId,Override>>}
const keys = <T extends object>(obj:T) => Object.keys(obj) as Array<keyof T>
function defaults():Profile {
  return {...structuredClone(palettes),font:'system',texture:'halo',name:'未命名',photo:'',cover:'',tail:false,flat:false,
    ...Object.fromEntries(keys(ranges).map(k=>[k,ranges[k][3]]))} as Profile
}
function cleanBase(value:unknown) {
  const p=defaults()
  if (!value || typeof value!=='object') return p
  const v=value as Profile
  for(const k of keys(ranges)){
    const [,min,max]=ranges[k]
    if(Number.isInteger(v[k]) && v[k]>=min && v[k]<=max) p[k]=v[k]
  }
  for(const mode of keys(palettes)) for(const k of keys(colors)){
    const color=v[mode]?.[k]
    if(typeof color==='string' && /^#[a-f0-9]{6}$/i.test(color)) p[mode][k]=color
  }
  if(typeof v.font==='string'&&Object.prototype.hasOwnProperty.call(fonts,v.font)) p.font=v.font
  if(typeof v.texture==='string'&&Object.prototype.hasOwnProperty.call(textures,v.texture)) p.texture=v.texture
  if(typeof v.name==='string') p.name=v.name.slice(0,24)
  if(typeof v.photo==='string' && v.photo.length<=900000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(v.photo))p.photo=v.photo
  if(typeof v.photo==='string' && /^(motion|still):[0-9a-f-]{36}$/.test(v.photo))p.photo=v.photo
  if(typeof v.cover==='string' && v.cover.length<=180000 && /^data:image\/jpeg;base64,[a-zA-Z0-9+/]+=*$/.test(v.cover))p.cover=v.cover
  p.flat=v.flat===true
  p.tail=v.tail===true
  return p
}
function resolve(p:Profile,id:ModuleId):Profile{
  const patch=p.modules?.[id]
  return patch?{...p,...patch,light:{...p.light,...patch.light},dark:{...p.dark,...patch.dark}}:p
}
function clean(value:unknown):Profile{
  const base=cleanBase(value)
  const modules=(value as Profile)?.modules
  if(!modules||typeof modules!=='object')return base
  for(const [,,id] of sections){
    const raw=modules[id]
    if(!raw||typeof raw!=='object')continue
    const safe=cleanBase(raw)
    const patch:Override={}
    for(const k of [...keys(ranges),'font','texture','tail','flat','photo'] as const){
      if(Object.prototype.hasOwnProperty.call(raw,k)&&safe[k]===raw[k])Object.assign(patch,{[k]:safe[k]})
    }
    for(const m of keys(palettes))for(const key of keys(colors)){
      if(raw[m]?.[key]===safe[m][key]) (patch[m]??={})[key]=safe[m][key]
    }
    if(Object.keys(patch).length)(base.modules??={})[id]=patch
  }
  return base
}
function patchProfile(base:Profile,id:ModuleId|null,patch:Override):Profile{
  if(!id)return {...base,...patch,light:{...base.light,...patch.light},dark:{...base.dark,...patch.dark}}
  const prior=base.modules?.[id]
  const next={...prior,...patch}
  for(const mode of keys(palettes))if(patch[mode])next[mode]={...prior?.[mode],...patch[mode]}
  return {...base,modules:{...base.modules,[id]:next}}
}
function inheritWallpaper(base:Profile,id:ModuleId):Profile{
  const modules={...base.modules},layer={...modules[id]}
  for(const key of ['texture','photo','artAlpha','offset','veil'] as const)delete layer[key]
  if(Object.keys(layer).length)modules[id]=layer
  else delete modules[id]
  return {...base,modules}
}
function storedFile(ref:string){return /^(motion|still):/.test(ref)}
function photos(profile:Profile) {
  return [profile,...Object.values(profile.modules??{})].filter(layer=>layer.photo)
}
function exportable(p:Profile,include:boolean){
  const copy=clean(p)
  if(!include)copy.cover=''
  for(const layer of [copy,...Object.values(copy.modules??{})]){
    if(include&&!layer.photo?.startsWith('motion:'))continue
    delete (layer as Override).photo
    if(layer.texture==='photo')layer.texture='plain'
  }
  return copy
}
function read(){
  try{
    const obj=JSON.parse(localStorage.getItem(storageKey)||'{}')
    const profiles:Profile[]=Array.isArray(obj.profiles)&&obj.profiles.length?obj.profiles.slice(0,40).map(clean):[defaults()]
    return {enabled:obj.enabled===true, slot:Number.isInteger(obj.slot)&&profiles[obj.slot]?Number(obj.slot):0,profiles}
  }catch{return {enabled:false,slot:0,profiles:[defaults()]}}
}
const useDesign=create(()=>({...read(),failed:false}))
// React previews stay synchronous. Coalesce only continuous adjustments,
// keeping file imports, profile switches, deletes and discrete edits durable.
let saveTimer: number | undefined
function persistDesign() {
  window.clearTimeout(saveTimer)
  saveTimer=undefined
  const {enabled,slot,profiles,failed}=useDesign.getState()
  try {
    localStorage.setItem(storageKey,JSON.stringify({enabled,slot,profiles}))
    if(failed)useDesign.setState({failed:false})
  } catch { if(!failed)useDesign.setState({failed:true}) }
}
function flushDesign() {
  if(saveTimer!==undefined)persistDesign()
}
function continuous(patch:Override){
  return keys(patch).some(k=>k in ranges||k==='light'||k==='dark')
}
function update(patch: Partial<ReturnType<typeof read>>,defer=false) {
  useDesign.setState(patch)
  if(!defer){persistDesign();return}
  window.clearTimeout(saveTimer)
  saveTimer=window.setTimeout(persistDesign,120)
}
function rgb(color:string){return [1,3,5].map(i=>parseInt(color.slice(i,i+2),16))}
function ink(color:string) {
  const [r,g,b]=rgb(color).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
  return r*.2126+g*.7152+b*.0722>.179?'#090d16':'#ffffff'
}
function watchMode(cb:()=>void) {
  const observer=new MutationObserver(cb)
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-mode']})
  return ()=>observer.disconnect()
}
const currentMode=():Mode=>document.documentElement.dataset.mode==='dark'?'dark':'light'
function designTokens(p:Profile,mode:Mode){
    const c=p[mode], text=ink(c.page)
    const mix=(a:string,b:string,n:number)=>'color-mix(in srgb,'+a+' '+n+'%,'+b+')'
    const edge=mix(text,'transparent',p.border)
    const panel=mix(c.surface,'transparent',p.opacity)
    const vars:Record<string,string>={
      primary:c.accent,'primary-rgb':rgb(c.accent).join(','),'on-primary':ink(c.accent),
      'primary-light':mix(c.accent,c.surface,14),'primary-hover':mix(text,c.accent,18),
      'primary-gradient':'linear-gradient(135deg,'+c.accent+','+mix(c.accent,c.surface,82)+')',
      'bg-primary':c.page,'bg-secondary':c.surface,'bg-tertiary':mix(c.surface,c.page,55),
      'bg-secondary-solid':c.surface,'bg-sidebar':c.rail,'bg-hover':mix(c.accent,c.surface,12),
      'card-bg':c.surface,'card-inner-bg':c.page,'text-primary':text,'text-secondary':mix(text,c.page,76),
      'text-tertiary':mix(text,c.page,63),'border-color':edge,'edition-hairline':edge,
      'star-rail':c.rail,'star-shelf':c.surface,'star-ink':text,'star-veil':panel,
      'star-surface':'var(--custom-art)','bg-gradient':'var(--custom-art)',
      'custom-panel':panel,'custom-panel-ink':ink(c.surface),'custom-rail-ink':ink(c.rail),
      'custom-font':faces[p.font],'custom-shadow':'0 8px 25px rgba(7,15,33,'+p.shadow/100+')',
      'custom-sent':c.sent,'custom-received':c.received,'custom-mine':ink(c.sent),'custom-theirs':ink(c.received)
    }
    for(const k of keys(ranges)) if(k!=='shadow'&&k!=='veil') vars['custom-'+k]=p[k]+(['width','opacity','border','leading','avatar','offset','midpoint'].includes(k)?'%':k==='angle'?'deg':k==='weight'?'':'px')
    vars['custom-mid']=c.mid
    vars['custom-end']=c.end
    vars['custom-corner']=p.tail?'3px':p.bubble+'px'
    vars['custom-chat']=mix(c.page,'transparent',p.chatAlpha)
    vars['custom-alpha']=String(p.artAlpha/100)
    vars['custom-photo']=p.photo.startsWith('data:')?'url("'+p.photo+'")':'none'
    vars['custom-veil']=mix(c.page,'transparent',p.veil)
    if(p.flat)vars['custom-shadow']='none'
    return vars
}
export const useCustomStyleEnabled=()=>useDesign(s=>s.enabled)
export const selectBuiltInStyle=()=>{useDock.setState({visible:false});update({enabled:false})}
const scenes=['聊天','任务选择','AI 助手'] as const
const shortcuts:ModuleId[]=['chat','tasks','ai']
function previewVars(p:Profile,mode:Mode){
  return Object.fromEntries(Object.entries(designTokens(p,mode)).map(([k,v])=>['--'+k,v])) as React.CSSProperties
}

const starterStyle = defaults()
function isEmptySlot(p:Profile){
  if(p.name!==starterStyle.name || p.photo || p.cover || Object.keys(p.modules??{}).length)return false
  if(p.font!==starterStyle.font || p.texture!==starterStyle.texture || p.flat || p.tail)return false
  return keys(ranges).every(k=>p[k]===starterStyle[k]) &&
    keys(palettes).every(m=>keys(colors).every(k=>p[m][k]===starterStyle[m][k]))
}

export function CustomStyleCards(){
  const {enabled,slot,profiles}=useDesign()
  const mode=useSyncExternalStore(watchMode,currentMode)
  // An unused editing slot isn't a saved design. Keep every actual user slot.
  if(!enabled && profiles.length===1 && isEmptySlot(profiles[0]))return null
  return <>{profiles.map((p,i)=>{
    const selected=enabled&&slot===i
    return <button key={i} role="radio" type="button" aria-checked={selected}
      className={'interface-style-card personal-card'+(selected?' selected':'')}
      onClick={()=>update({enabled:true,slot:i})}>
      <span className="personal-mini" data-preview-art={p.texture} style={previewVars(p,mode)} aria-hidden="true">
        <i/><i/><i/><i/>{p.cover&&<img className="personal-cover" src={p.cover} alt=""/>}
      </span>
      <span className="style-card-meta"><small>自定义 · {String(i+1).padStart(2,'0')}</small>
        <strong>{p.name.trim()||'未命名'}</strong><span>{textures[p.texture]} · {fonts[p.font]} · {p.size}px</span></span>
      <span className="style-selection" aria-hidden="true">{selected&&<Check size={12}/>}</span>
    </button>
  })}</>
}

function DesignPreview({profile:p,mode,changeMode,id,select}:{profile:Profile;mode:Mode;changeMode:(m:Mode)=>void;id:ModuleId;select:(id:ModuleId)=>void}){
  const scene=shortcuts.indexOf(id)
  const show=(i:number)=>select(shortcuts[i])
  const module=info(id)
  const icons=[MessageCircle,LayoutGrid,Sparkles]
  return <div className="studio-stage">
    <div className="studio-tools">
      <div>{scenes.map((s,i)=><button key={s} type="button" aria-pressed={scene===i} onClick={()=>show(i)}>{s}</button>)}</div>
      <div>{(['light','dark'] as const).map(m=><button key={m} type="button" aria-label={m==='light'?'预览浅色':'预览深色'} aria-pressed={mode===m} onClick={()=>changeMode(m)}>{m==='light'?<Sun size={15}/>:<Moon size={15}/>}</button>)}</div>
    </div>
    <div key={id} className="studio-window" data-preview-art={p.texture} style={previewVars(p,mode)}>
      {p.texture==='photo'&&storedFile(p.photo)&&<MotionLayer key={p.photo} id={p.photo.split(':')[1]}/>}
      <div className="studio-side"><b>oOo</b>{icons.map((Icon,i)=><button key={i} type="button" aria-label={'切换至'+scenes[i]} onClick={()=>show(i)} aria-pressed={scene===i}><Icon size={16}/><span>{scenes[i]}</span></button>)}</div>
      <div className="studio-page">
        <header>{scene===0?'小晴':module[1]}<span>•••</span></header>
        {module[3]==='chat'?<div className="studio-convo"><time>今天　19:26</time>
          <div><i>{scene===0?'晴':'AI'}</i><span>{module[5]}</span></div>
          <div className="mine"><i>我</i><span>{module[6]}<br/>我带上相机。</span></div>
          <div><i>晴</i><span>那我带两杯热可可。</span></div></div>
          :scene===1?<div className="studio-tasks"><strong>今天，想做点什么？</strong>{['回顾聊天','查看照片','年度报告','导出中心'].map((label,i)=>{
            const Icon=[MessageCircle,ImageIcon,ChartNoAxesColumn,Download][i]
            return <div key={i}><Icon size={20}/>{label}</div>
          })}</div>
          :scene===2?<div className="studio-ai"><Sparkles size={26}/><strong>想找回哪一段聊天？</strong><span>一起回顾最近的对话</span></div>:<ModuleScene id={id}/>}
        {(module[3]==='chat'||scene===2)&&<div className="studio-input">{scene!==2?'输入文字…':'问问助手…'}<Send size={14}/></div>}
      </div>
    </div>
    <div className="studio-caption"><span>实时预览 · 示例内容</span><span>{p.name||'未命名'}</span></div>
  </div>
}
const useDock=create(()=>({visible:false}))
async function localPhoto(file:File,cover=false){
  if(!cover&&['image/gif','video/mp4'].includes(file.type))return 'motion:'+await saveMotion(file)
  if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>16000000)throw Error()
  const bitmap=await createImageBitmap(file)
  try{
    const canvas=document.createElement('canvas'),scale=Math.min(1,(cover?440:1440)/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height)
    const photo=canvas.toDataURL('image/jpeg',.78)
    if(photo.length>(cover?180000:900000)||!photo.startsWith('data:image/jpeg;'))throw Error()
    return photo
  }finally{bitmap.close()}
}
export function CustomAppearanceController({path='/'}:{path?:string}){
  const id=routeModule(path)
  useEffect(()=>{
    if(!location.href.includes('notification')&&localStorage.getItem(storageKey)){
      const stored=useDesign.getState().profiles.flatMap(profile=>photos(profile).map(v=>v.photo||''))
      void tidyWallpapers(new Set(stored)).catch(()=>{})
    }
  },[])
  const dock=useDock(state=>state.visible)
  const {enabled,profiles,slot}=useDesign()
  const mode=useSyncExternalStore(watchMode,currentMode)
  useEffect(()=>{
    const sync=(e:StorageEvent)=>{
      if(e.key===storageKey && saveTimer===undefined)useDesign.setState(read())
    }
    const hidden=()=>{if(document.hidden)flushDesign()}
    const events=['pointerup','pointercancel','pagehide','blur']
    for(const event of events)window.addEventListener(event,flushDesign)
    document.addEventListener('visibilitychange',hidden)
    window.addEventListener('storage',sync)
    return ()=>{
      for(const event of events)window.removeEventListener(event,flushDesign)
      document.removeEventListener('visibilitychange',hidden)
      window.removeEventListener('storage',sync)
      flushDesign()
    }
  },[])
  const original=useRef(new Map<string,[string,string]>())
  const applied=useRef(new Map<string,string>())
  useLayoutEffect(()=>{
    if(!enabled)return
    const root=document.documentElement
    return ()=>{
      delete root.dataset.customStyle
      delete root.dataset.customModule
      for(const [k,[value,priority]] of original.current)root.style.setProperty(k,value,priority)
      original.current.clear()
      applied.current.clear()
    }
  },[enabled])
  useLayoutEffect(()=>{
    if(!enabled)return
    const root=document.documentElement
    const p=resolve(profiles[slot],id)
    for(const [key,value] of Object.entries(designTokens(p,mode))){
      const k='--'+key
      if(applied.current.get(k)===value)continue
      if(!original.current.has(k))original.current.set(k,[root.style.getPropertyValue(k),root.style.getPropertyPriority(k)])
      root.style.setProperty(k,value,'important')
      applied.current.set(k,value)
    }
    if(root.dataset.customModule!==id)root.dataset.customModule=id
    if(root.dataset.customStyle!==p.texture)root.dataset.customStyle=p.texture
  },[enabled,slot,profiles,mode,id])
  const active=resolve(profiles[slot],id)
  const [host,setHost]=useState<Element|null>(null)
  useLayoutEffect(()=>{
    if(!enabled||active.texture!=='photo'||!storedFile(active.photo)){setHost(null);return}
    const find=()=>document.querySelector('#app .main-layout main.content')
    const el=find()
    if(el){setHost(el);return}
    const observer=new MutationObserver(()=>{const next=find();if(next){setHost(next);observer.disconnect()}})
    observer.observe(document.body,{childList:true,subtree:true})
    return ()=>observer.disconnect()
  },[enabled,path,active.texture,active.photo])
  return <>{enabled&&host&&active.texture==='photo'&&storedFile(active.photo)&&createPortal(<MotionLayer key={active.photo} id={active.photo.split(':')[1]}/>,host)}
    {enabled&&dock&&<LiveDock id={id} mode={mode}/>}</>
}


const layoutKeys:Range[]=['radius','control','gap','row','opacity','border','shadow','fade','density','railWidth']
const textKeys:Range[]=['uiSize','size','leading','weight','tracking','bubble','space','width','avatar']
const artKeys:Range[]=['chatAlpha','artAlpha','veil','offset','angle','midpoint']
const suffix=(k:Range)=>['chatAlpha','artAlpha','width','opacity','border','shadow','avatar','leading','midpoint','veil','offset'].includes(k)?'%':k==='angle'?'°':k==='weight'?'':'px'

function LiveDock({id,mode}:{id:ModuleId;mode:Mode}){
  const {profiles,slot,failed}=useDesign()
  const [small,setSmall]=useState(false)
  const [left,setLeft]=useState(()=>window.innerWidth<1280)
  useEffect(()=>{
    const narrow=window.matchMedia('(width < 1280px)')
    const switchSide=()=>setLeft(narrow.matches)
    narrow.addEventListener('change',switchSide)
    return ()=>narrow.removeEventListener('change',switchSide)
  },[])
  const [local,setLocal]=useState(true)
  const [tab,setTab]=useState(0)
  const [error,setError]=useState('')
  const base=profiles[slot], p=resolve(base,id)
  const [saved,setSaved]=useState<Profile>()
  const selected=local?p:base
  const current=useRef({id,slot,local})
  current.current={id,slot,local}
  const write=(value:Profile,defer=false)=>{
    if(!saved)setSaved(base)
    update({profiles:profiles.map((v,i)=>i===slot?value:v)},defer)
  }
  useEffect(()=>{setSaved(undefined);setError('')},[slot])
  const edit=(patch:Override)=>write(patchProfile(base,local?id:null,patch),continuous(patch))
  const reset=()=>{const modules={...base.modules};delete modules[id];write({...base,modules})}
  const changePhoto=async(file:File)=>{
    setError('')
    try{
      const photo=await storeStill(await localPhoto(file))
      if(current.current.slot!==slot||current.current.local!==local||current.current.id!==id||useDesign.getState().profiles[slot]!==base||!useDock.getState().visible)return
      edit({texture:'photo',photo})
    }catch{setError('无法读取壁纸，请使用 JPG、PNG、WebP，或 100 MB 内、可播放的 MP4 / GIF。')}
  }
  const sliders=(list:Range[])=>list.map(k=><label className="live-range" key={k}>
    <span>{ranges[k][0]}</span><input type="range" aria-label={ranges[k][0]} min={ranges[k][1]} max={ranges[k][2]} style={{'--fill':((selected[k]-ranges[k][1])/(ranges[k][2]-ranges[k][1])*100)+'%'} as React.CSSProperties} value={selected[k]} onChange={e=>edit({[k]:Number(e.target.value)})}/><output>{selected[k]}{suffix(k)}</output>
  </label>)
  const heading=info(id)[1]
  return createPortal(<aside className={'style-live'+(left?' left':'')+(small?' compact':'')} aria-label="实景调色">
    <header>
      <button className="live-name" type="button" aria-label={small?'展开设计室':'收起设计室'} onClick={()=>setSmall(!small)} aria-expanded={!small}>
        <Palette size={16}/>{small?heading:'设计室'}</button>
      {!small&&<button type="button" title="切换停靠侧" aria-label="切换停靠侧" onClick={()=>setLeft(!left)}><ArrowLeftRight size={15}/></button>}
      {!small&&<button type="button" title="收起设计室" aria-label="最小化面板" onClick={()=>setSmall(true)}><PanelRightClose size={15}/></button>}
      <button className="live-done" type="button" onClick={()=>useDock.setState({visible:false})}>完成</button>
    </header>
    {!small&&<>
      <div className="live-top">
        <select aria-label="当前风格方案" value={slot} onChange={e=>update({slot:Number(e.target.value)})}>
          {profiles.map((v,i)=><option key={i} value={i}>{i+1} · {v.name||'未命名'}</option>)}
        </select>
        <div className="live-scope">
          <button type="button" aria-pressed={!local} onClick={()=>setLocal(false)}>全局</button>
          <button type="button" aria-pressed={local} onClick={()=>setLocal(true)}>{heading}</button>
        </div>
        <nav aria-label="设计分组">{['配色','背景','布局','文字'].map((title,i)=><button key={title} type="button" aria-pressed={tab===i} onClick={()=>setTab(i)}>{title}</button>)}</nav>
      </div>
      <section key={tab}>
        {tab===0&&<label className="live-rename">风格名称<input type="text" value={base.name} maxLength={24} onChange={e=>write({...base,name:e.target.value})}/></label>}
        {base.modules?.[id]&&!local&&<p>此页有独立设置。只跟随未单独调整的参数。</p>}
        {tab===0&&<><p>{mode==='dark'?'深色':'浅色'}配色 · 跟随当前界面</p>
        {keys(colors).map(k=><label className="live-color" key={k}><StudioColor title={colors[k]} value={selected[mode][k]} change={color=>edit({[mode]:{[k]:color}})}/>{colors[k]}<code>{selected[mode][k].toUpperCase()}</code></label>)}</>}
        {tab===1&&<><div className="live-pills">{keys(textures).map(k=><button key={k} type="button" aria-pressed={selected.texture===k} onClick={()=>edit({texture:k})}>{textures[k]}</button>)}</div>
        <label className="live-upload"><Upload size={14}/>图片 / GIF / MP4<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,.mp4,.gif" onChange={e=>{const f=e.target.files?.[0];if(f)void changePhoto(f);e.target.value=''}}/></label>
        {local&&base.modules?.[id]?.texture&&<button type="button" onClick={()=>write(inheritWallpaper(base,id))}>跟随全局壁纸</button>}
        {selected.photo&&<button type="button" onClick={()=>edit({photo:'',texture:'plain'})}>移除壁纸</button>}
        {sliders(artKeys)}</>}
        {tab===2&&<>{sliders(layoutKeys)}<button className="live-toggle" type="button" aria-pressed={selected.flat} onClick={()=>edit({flat:!selected.flat})}>无阴影</button></>}
        {tab===3&&<><div className="live-pills">{keys(fonts).map(k=><button type="button" key={k} aria-pressed={selected.font===k} onClick={()=>edit({font:k})}>{fonts[k]}</button>)}</div>{sliders(textKeys)}
          <button className="live-toggle" type="button" aria-pressed={selected.tail} onClick={()=>edit({tail:!selected.tail})}>非对称气泡</button></>}
      </section>
      {(failed||error)&&<p role="alert">{failed?'存储空间不足，修改仅本次生效。':error}</p>}
      <footer>
        <button type="button" disabled={!saved} onClick={()=>{if(saved)write(saved);setSaved(undefined)}}><RotateCcw size={13}/>还原本次</button>
        {local&&base.modules?.[id]?<button type="button" onClick={reset}>跟随全局</button>:<span>{failed?'暂未保存':'自动保存'}</span>}
      </footer>
    </>}
  </aside>,document.body)
}

export default function CustomAppearance({onLive}:{onLive?:()=>void}={}){
  const {enabled,slot,profiles,failed}=useDesign()
  const [open,setOpen]=useState(false)
  const [wide,setWide]=useState(false)
  const appMode=useSyncExternalStore(watchMode,currentMode)
  const [mode,setMode]=useState<Mode>(appMode)
  useEffect(()=>setMode(appMode),[appMode])
  useEffect(()=>{setDeleting(false);setWithPhoto(false)},[slot])
  useEffect(()=>{
    if(!wide)return
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setWide(false)}}
    window.addEventListener('keydown',escape,true)
    return ()=>window.removeEventListener('keydown',escape,true)
  },[wide])
  const [id,select]=useState<ModuleId>('chat')
  const [local,setLocal]=useState(false)
  const base=profiles[slot]
  const index=slot, p=local?resolve(base,id):base, c=p[mode]
  const mediaRequests=useRef(new Map<string,symbol>())
  useLayoutEffect(()=>()=>mediaRequests.current.clear(),[slot])
  const beginMedia=(target:string)=>{
    const request=Symbol()
    mediaRequests.current.set(target,request)
    return ()=>mediaRequests.current.get(target)===request && useDesign.getState().slot===index
  }
  const replace=(profile:Profile,defer=false)=>{
    const latest=useDesign.getState()
    if(latest.slot!==index || latest.profiles[index]!==base)return
    update({profiles:latest.profiles.map((item,i)=>i===index?profile:item)},defer)
  }
  const resetModule=()=>{const modules={...base.modules};delete modules[id];replace({...base,modules})}
  const [error,setError]=useState('')
  const [deleting,setDeleting]=useState(false)
  const edit=(patch:Override)=>replace(patchProfile(base,local?id:null,patch),continuous(patch))
  const add=(profile:Profile)=>{
    if(profiles.length>=40){setError('已达到 40 个方案的上限。');return}
    setDeleting(false)
    setError('')
    update({enabled:true,slot:profiles.length,profiles:[...profiles,profile]})
  }
  const [withPhoto,setWithPhoto]=useState(false)
  const [notice,setNotice]=useState('')
  const exportStyle=async(all:boolean)=>{
    setError('');setNotice('')
    const selection=(all?profiles:[base]).map(item=>exportable(item,withPhoto))
    const packet=all?{version:2,profiles:selection,slot}:{version:1,profile:selection[0]}
    try{
      const dialog=await window.electronAPI.dialog.saveFile({
        title:'导出自定义风格',defaultPath:all?'oOo-全部风格.json':'oOo-'+(p.name.replace(/[\\/:*?"<>|]/g,'_')||'风格')+'.json',
        filters:[{name:'oOo 风格',extensions:['json']}]
      })
      if(dialog.canceled||!dialog.filePath)return
      if(!/\.json$/i.test(dialog.filePath))throw Error()
      for(const item of selection)for(const layer of photos(item)){
        if(layer.photo?.startsWith('still:'))layer.photo=await readStill(layer.photo)
      }
      const bytes=new TextEncoder().encode(JSON.stringify(packet,null,2))
      if(bytes.length>37000000){setError('含壁纸的文件超过 37 MB，请分开导出方案。');return}
      let text=''
      for(let offset=0;offset<bytes.length;offset+=16384)text+=String.fromCharCode(...bytes.subarray(offset,offset+16384))
      const result=await window.electronAPI.file.writeBase64(dialog.filePath,btoa(text))
      if(!result.success)throw Error()
      setNotice('已导出 '+selection.length+' 个风格'+(selection.some(item=>photos(item).length)?'，包含壁纸。':'，不含壁纸。'))
    }catch{setError('保存失败，请选择可写入的位置并保留 .json 后缀。')}
  }
  const importStyle=async(file:File)=>{
    setError('');setNotice('')
    try{
      if(file.size>37000000)throw Error()
      const data=JSON.parse(await file.text())
      const items:unknown[]=data.version===1?[data.profile]:data.version===2?data.profiles:null
      if(!Array.isArray(items)||!items.length||items.length>40)throw Error()
      const incoming:Profile[]=[]
      for(const raw of items){
        const item=raw as Profile
        if(!item?.light||!item.dark||typeof item.light!=='object'||typeof item.dark!=='object')throw Error()
        const profile=clean(item)
        if(profile.cover){
          const img=new Image();img.src=profile.cover;await img.decode()
          if(Math.max(img.naturalWidth,img.naturalHeight)>440)throw Error()
        }
        for(const layer of photos(profile)){
          if(storedFile(layer.photo||''))throw Error()
          const photo=new Image()
          photo.src=layer.photo!
          await photo.decode()
          if(photo.naturalWidth>1440||photo.naturalHeight>1440)throw Error()
          layer.photo=await storeStill(layer.photo!)
        }
        if(!profile.photo&&profile.texture==='photo')profile.texture='plain'
        for(const [,,moduleId] of sections){
          const layer=profile.modules?.[moduleId]
          if(layer?.texture==='photo'&&!resolve(profile,moduleId).photo)layer.texture='plain'
        }
        incoming.push(profile)
      }
      const current=useDesign.getState().profiles
      if(current.length+incoming.length>40){setError('剩余位置不足，最多保留 40 个方案。');return}
      const selected=Number.isInteger(data.slot)&&incoming[data.slot]?data.slot:0
      update({enabled:true,slot:current.length+selected,profiles:[...current,...incoming]})
      setDeleting(false);setWithPhoto(false)
      setNotice('已新增 '+incoming.length+' 个风格，原方案保留。')
    }catch{setError('请使用 oOo 导出的有效风格 JSON 文件。')}
  }
  const wallpaper=async(file:File,target:ModuleId|null=local?id:null)=>{
    const current=beginMedia('wallpaper:'+(target??'global'))
    try{
      const data=await localPhoto(file)
      if(!current())return
      const photo=await storeStill(data)
      if(!current())return
      const latest=useDesign.getState().profiles
      const profile=latest[index]
      const layer=target?profile.modules?.[target]:profile
      const prior=target?base.modules?.[target]:base
      if(layer?.photo!==prior?.photo || layer?.texture!==prior?.texture)return
      update({profiles:latest.map((item,i)=>i===index?patchProfile(item,target,{texture:'photo',photo}):item)})
      setError('');setNotice((target?info(target)[1]:'全局')+'壁纸已更新')
    }catch{if(current())setError('无法读取壁纸，请使用 JPG、PNG、WebP，或 100 MB 内、可播放的 MP4 / GIF。')}
  }
  const chooseCover=async(file:File)=>{
    const current=beginMedia('cover')
    try{
      const cover=await localPhoto(file,true)
      if(!current())return
      const latest=useDesign.getState().profiles
      if(latest[index].cover!==base.cover)return
      update({profiles:latest.map((item,i)=>i===index?{...item,cover}:item)})
      setError('')
    }catch{if(current())setError('请使用 JPG、PNG 或 WebP 图片作为封面。')}
  }
  const startLive=()=>{update({enabled:true});useDock.setState({visible:true});setWide(false);onLive?.()}
  const panel=<section className={'custom-editor'+(wide?' studio-wide':'')} aria-label="自定义风格">
    <div className="ce-head">
      <button type="button" className="ce-title" aria-expanded={open} onClick={()=>{setOpen(!open);setWide(false)}}>
        <Palette size={18}/> 自定义风格 <ChevronDown size={14}/>
      </button>
      <div className="studio-actions">
      {onLive&&!wide&&<button type="button" className="studio-enter" onClick={startLive}><Palette size={15}/>打开设计室</button>}
      {(!onLive||wide||open)&&<button type="button" className="studio-expand" onClick={()=>{setOpen(true);setWide(!wide)}}>{wide?<Minimize2 size={15}/>:<Maximize2 size={15}/>}{wide?'收起预览':onLive?'示例预览':'打开设计室'}</button>}
      <button type="button" className={'glass-switch '+(enabled?'on':'')} role="switch" aria-label="启用自定义风格" aria-checked={enabled}
        onClick={()=>{if(enabled)useDock.setState({visible:false});update({enabled:!enabled})}}><span/></button></div>
    </div>
    {onLive&&!wide?<div className="studio-brief"><span>{p.name||'未命名'} · {enabled?'已启用':'未启用'}</span><button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>方案管理与导入导出 <ChevronDown size={13}/></button></div>:<p>{enabled?'当前方案已应用，修改会自动保存。':'在设计室里预览和编辑，打开右侧开关即可应用。'}</p>}
    {failed&&<p role="alert">本次调整仅临时生效，无法写入本地设置。</p>}
    {open&&<>
      <div className="ce-row">
        <select aria-label="我的方案" value={slot} onChange={e=>{setDeleting(false);update({slot:Number(e.target.value)})}}>
          {profiles.map((item,i)=><option key={i} value={i}>{i+1} · {item.name||'未命名'}</option>)}
        </select>
        <input aria-label="方案名称" title="修改风格名称" placeholder="风格名称" maxLength={24} type="text" value={p.name} onChange={e=>replace({...base,name:e.target.value})}/>
        <button type="button" onClick={()=>add({...defaults(),name:'新风格 '+(profiles.length+1)})}><Plus size={14}/>新建</button>
        <button type="button" onClick={()=>add({...base,name:(p.name.slice(0,20)+' 副本')})}><Copy size={14}/>复制</button>
        <button type="button" disabled={profiles.length===1} onClick={()=>setDeleting(!deleting)}><Trash2 size={14}/>删除</button>
      </div>
      <div className="ce-row style-identity">
        {base.cover&&<img src={base.cover} alt="风格封面"/>}
        <label className="ce-file"><ImageIcon size={14}/> 风格封面<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void chooseCover(f);e.target.value=''}}/></label>
        {base.cover&&<button type="button" onClick={()=>replace({...base,cover:''})}>恢复图案</button>}
        <small>名称和封面同步显示在风格列表。动态壁纸仅保存在本机，不随方案导出。</small>
      </div>
      {deleting&&<div className="ce-row">删除当前方案？
        <button type="button" onClick={()=>{update({profiles:profiles.filter((_,i)=>i!==index),slot:0});setDeleting(false)}}>确认删除</button>
        <button type="button" onClick={()=>setDeleting(false)}>取消</button></div>}
      <div className="ce-row">
        <label className="ce-file"><Upload size={13}/> 导入<input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void importStyle(f);e.target.value=''}}/></label>
        <button type="button" onClick={()=>void exportStyle(false)}><Download size={13}/> 导出当前</button>
        <button type="button" onClick={()=>void exportStyle(true)}><Download size={13}/> 导出全部</button>
        {profiles.some(v=>v.cover||photos(v).length)&&<label><input type="checkbox" checked={withPhoto} onChange={e=>setWithPhoto(e.target.checked)}/> 包含静态壁纸和封面</label>}
        <button type="button" onClick={()=>local?resetModule():replace({...defaults(),modules:base.modules,name:base.name})}><RotateCcw size={13}/> {local?'恢复全局':'恢复参数'}</button>
      </div>
      <details className="module-walls">
        <summary>模块壁纸 <span>已单独设置 {sections.filter(([,,key])=>base.modules?.[key]?.texture==='photo').length} 项</span></summary>
        <div className="ce-row">
          <select aria-label="壁纸所属模块" value={id} onChange={e=>{select(e.target.value as ModuleId);setLocal(true)}}>
            {groups.map(g=><optgroup key={g} label={g}>{sections.filter(m=>m[0]===g).map(([,title,key])=><option value={key} key={key}>{title}{base.modules?.[key]?.texture==='photo'?' · 独立壁纸':''}</option>)}</optgroup>)}
          </select>
          <label className="ce-file"><ImageIcon size={14}/>更换壁纸<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,.mp4,.gif" onChange={e=>{const f=e.target.files?.[0];if(f){setLocal(true);void wallpaper(f,id)}e.target.value=''}}/></label>
          <button type="button" disabled={!base.modules?.[id]?.texture} onClick={()=>replace(inheritWallpaper(base,id))}>跟随全局壁纸</button>
        </div>
        <small>只调整所选页面，保留该页的配色和布局。支持图片、GIF、MP4。</small>
      </details>
      {notice&&!error&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
      {(!onLive||wide)&&<><div className="studio-scope">
        <label>预览页面<select aria-label="预览页面" value={id} onChange={e=>select(e.target.value as ModuleId)}>
          {groups.map(g=><optgroup key={g} label={g}>{sections.filter(m=>m[0]===g).map(([,title,key])=><option value={key} key={key}>{title}{base.modules?.[key]?' · 已定制':''}</option>)}</optgroup>)}
        </select></label>
        <div><button type="button" aria-pressed={!local} onClick={()=>setLocal(false)}>全局方案</button><button type="button" aria-pressed={local} onClick={()=>setLocal(true)}>仅此模块</button></div>
        <small>{local?(base.modules?.[id]?'未调整项跟随全局':'调整后独立保存'):(base.modules?.[id]?'当前预览全局默认值，切换到「仅此模块」查看定制':'全局调整同步至所有未单独设置的项目')}</small>
        {onLive&&<button type="button" className="studio-expand" onClick={startLive}>实景调色</button>}
      </div>
      <div className="studio-body">
      <DesignPreview profile={p} mode={mode} changeMode={setMode} id={id} select={select}/>
      <div className="studio-controls">
      <div className="studio-legend">{mode==='dark'?'深色':'浅色'}配色 · 两套配色独立保存</div>
      <div className="ce-swatches">{keys(colors).map(k=><label key={k}><StudioColor title={colors[k]} value={c[k]} change={color=>edit({[mode]:{[k]:color}})}/>{colors[k]}</label>)}</div>
      <div className="ce-row">背景{keys(textures).map(k=><button type="button" key={k} aria-pressed={p.texture===k} onClick={()=>edit({texture:k})}>{textures[k]}</button>)}</div>
      <div className="ce-row">
        <label className="ce-file"><Upload size={14}/> 图片 / GIF / MP4<input type="file" accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,.mp4,.gif" onChange={e=>{const f=e.target.files?.[0];if(f)void wallpaper(f);e.target.value=''}}/></label>
        {p.photo&&<button type="button" onClick={()=>edit({photo:'',texture:'plain'})}>移除壁纸</button>}
        <button type="button" aria-pressed={p.tail} onClick={()=>edit({tail:!p.tail})}>非对称气泡</button>
        <button type="button" aria-pressed={p.flat} onClick={()=>edit({flat:!p.flat})}>无阴影</button>
      </div>
      <div className="ce-row">字体{keys(fonts).map(k=><button type="button" key={k} aria-pressed={p.font===k} onClick={()=>edit({font:k})}>{fonts[k]}</button>)}</div>
      <div className="ce-sliders">{keys(ranges).map(k=>{
        const [label,min,max]=ranges[k]
        return <label key={k}>{label}<input type="range" aria-label={label} min={min} max={max} value={p[k]} onChange={e=>edit({[k]:Number(e.target.value)})}/><output>{p[k]}{['chatAlpha','artAlpha','width','opacity','border','shadow','avatar','leading','midpoint','veil','offset'].includes(k)?'%':k==='angle'?'°':k==='weight'?'':'px'}</output></label>
      })}</div>
      </div></div></>}
    </>}
  </section>
  return wide?createPortal(<dialog className="studio-dialog" aria-label="风格设计室" ref={node=>{if(node&&!node.open)node.showModal()}} onCancel={()=>setWide(false)}>{panel}</dialog>,document.body):panel
}

