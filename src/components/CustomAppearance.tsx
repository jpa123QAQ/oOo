import {createPortal} from 'react-dom'
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { create } from 'zustand'
import { Check, ChartNoAxesColumn, Image as ImageIcon, MessageCircle, Send, Sparkles, Sun, Moon, LayoutGrid, Maximize2, Minimize2, Palette, RotateCcw, ChevronDown, Plus, Copy, Trash2, Download, Upload } from 'lucide-react'
import './CustomAppearance.scss'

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
  radius:['面板圆角',0,32,16], bubble:['气泡圆角',0,32,18], size:['聊天字号',12,24,15],
  space:['气泡内距',5,18,10], width:['气泡宽度',50,95,72], opacity:['面板不透明度',60,100,92],
  border:['边线强度',0,45,13], shadow:['阴影浓度',0,35,8], density:['导航间距',0,12,3],
  angle:['渐变角度',0,360,130], midpoint:['色彩分界',5,95,50], veil:['背景遮罩',0,95,48],
  offset:['壁纸位置',0,100,50], leading:['文字行高',120,220,165], tracking:['字间距',0,5,0],
  avatar:['头像圆角',0,50,28], weight:['字重',300,800,400], railWidth:['导航栏宽度',174,258,200]
} as const
type Range = keyof typeof ranges
type Profile = Record<Range,number> & typeof palettes & {font:keyof typeof fonts; texture:keyof typeof textures; name:string; photo:string; tail:boolean; flat:boolean}
const keys = <T extends object>(obj:T) => Object.keys(obj) as Array<keyof T>
function defaults():Profile {
  return {...structuredClone(palettes),font:'system',texture:'halo',name:'未命名',photo:'',tail:false,flat:false,
    ...Object.fromEntries(keys(ranges).map(k=>[k,ranges[k][3]]))} as Profile
}
function clean(value:unknown) {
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
  p.flat=v.flat===true
  p.tail=v.tail===true
  return p
}
function read(){
  try{
    const obj=JSON.parse(localStorage.getItem(storageKey)||'{}')
    const profiles:Profile[]=Array.isArray(obj.profiles)&&obj.profiles.length?obj.profiles.slice(0,40).map(clean):[defaults()]
    return {enabled:obj.enabled===true, slot:Number.isInteger(obj.slot)&&profiles[obj.slot]?Number(obj.slot):0,profiles}
  }catch{return {enabled:false,slot:0,profiles:[defaults()]}}
}
const useDesign=create(()=>({...read(),failed:false}))
function update(patch: Partial<ReturnType<typeof read>>) {
  useDesign.setState(patch)
  const {enabled,slot,profiles}=useDesign.getState()
  try{localStorage.setItem(storageKey,JSON.stringify({enabled,slot,profiles}));useDesign.setState({failed:false})}
  catch{useDesign.setState({failed:true})}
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
    vars['custom-photo']=p.photo?'url("'+p.photo+'")':'none'
    vars['custom-veil']=mix(c.page,'transparent',p.veil)
    if(p.flat)vars['custom-shadow']='none'
    return vars
}
export const useCustomStyleEnabled=()=>useDesign(s=>s.enabled)
export const selectBuiltInStyle=()=>update({enabled:false})
const scenes=['聊天','任务选择','AI 助手'] as const
function previewVars(p:Profile,mode:Mode){
  return Object.fromEntries(Object.entries(designTokens(p,mode)).map(([k,v])=>['--'+k,v])) as React.CSSProperties
}

export function CustomStyleCards(){
  const {enabled,slot,profiles}=useDesign()
  const mode=useSyncExternalStore(watchMode,currentMode)
  return <>{profiles.map((p,i)=>{
    const selected=enabled&&slot===i
    return <button key={i} role="radio" type="button" aria-checked={selected}
      className={'interface-style-card personal-card'+(selected?' selected':'')}
      onClick={()=>update({enabled:true,slot:i})}>
      <span className="personal-mini" data-preview-art={p.texture} style={previewVars(p,mode)} aria-hidden="true">
        <i/><i/><i/><i/>
      </span>
      <span className="style-card-meta"><small>自定义 · {String(i+1).padStart(2,'0')}</small>
        <strong>{p.name.trim()||'未命名'}</strong><span>{textures[p.texture]} · {fonts[p.font]} · {p.size}px</span></span>
      <span className="style-selection" aria-hidden="true">{selected&&<Check size={12}/>}</span>
    </button>
  })}</>
}

function DesignPreview({profile:p,mode,changeMode}:{profile:Profile;mode:Mode;changeMode:(m:Mode)=>void}){
  const [scene,show]=useState<number>(0)
  const icons=[MessageCircle,LayoutGrid,Sparkles]
  return <div className="studio-stage">
    <div className="studio-tools">
      <div>{scenes.map((s,i)=><button key={s} type="button" aria-pressed={scene===i} onClick={()=>show(i)}>{s}</button>)}</div>
      <div>{(['light','dark'] as const).map(m=><button key={m} type="button" aria-label={m==='light'?'预览浅色':'预览深色'} aria-pressed={mode===m} onClick={()=>changeMode(m)}>{m==='light'?<Sun size={15}/>:<Moon size={15}/>}</button>)}</div>
    </div>
    <div className="studio-window" data-preview-art={p.texture} style={previewVars(p,mode)}>
      <div className="studio-side"><b>oOo</b>{icons.map((Icon,i)=><button key={i} type="button" aria-label={'切换至'+scenes[i]} onClick={()=>show(i)} aria-pressed={scene===i}><Icon size={16}/><span>{scenes[i]}</span></button>)}</div>
      <div className="studio-page">
        <header>{scene===0?'小晴':scenes[scene]}<span>•••</span></header>
        {scene===0?<div className="studio-convo"><time>今天　19:26</time>
          <div><i>晴</i><span>今晚一起看星星吗？</span></div>
          <div className="mine"><i>我</i><span>好，天台见。<br/>我带上相机。</span></div>
          <div><i>晴</i><span>那我带两杯热可可。</span></div></div>
          :scene===1?<div className="studio-tasks"><strong>今天，想做点什么？</strong>{['回顾聊天','查看照片','年度报告','导出中心'].map((label,i)=>{
            const Icon=[MessageCircle,ImageIcon,ChartNoAxesColumn,Download][i]
            return <div key={i}><Icon size={20}/>{label}</div>
          })}</div>
          :<div className="studio-ai"><Sparkles size={26}/><strong>想找回哪一段聊天？</strong><span>一起回顾最近的对话</span></div>}
        {scene!==1&&<div className="studio-input">{scene===0?'输入文字…':'问问助手…'}<Send size={14}/></div>}
      </div>
    </div>
    <div className="studio-caption"><span>实时预览 · 示例内容</span><span>{p.name||'未命名'}</span></div>
  </div>
}
export function CustomAppearanceController(){
  const {enabled,profiles,slot}=useDesign()
  const mode=useSyncExternalStore(watchMode,currentMode)
  useEffect(()=>{
    const sync=(e:StorageEvent)=>{if(e.key===storageKey)useDesign.setState(read())}
    window.addEventListener('storage',sync)
    return ()=>window.removeEventListener('storage',sync)
  },[])
  useLayoutEffect(()=>{
    if(!enabled)return
    const root=document.documentElement
    const p=profiles[slot]
    const vars=designTokens(p,mode)
    const prev=Object.keys(vars).map(k=>[k,root.style.getPropertyValue('--'+k),root.style.getPropertyPriority('--'+k)])
    for(const [k,v] of Object.entries(vars))root.style.setProperty('--'+k,v,'important')
    root.dataset.customStyle=p.texture
    return ()=>{delete root.dataset.customStyle;for(const [k,v,priority] of prev)root.style.setProperty('--'+k,v,priority)}
  },[enabled,slot,profiles,mode])
  return null
}


export default function CustomAppearance(){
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
  const index=slot, p=profiles[index], c=p[mode]
  const [error,setError]=useState('')
  const [deleting,setDeleting]=useState(false)
  const edit=(patch:Partial<Profile>)=>update({profiles:profiles.map((item,i)=>i===index?{...p,...patch}:item)})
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
    const selection=(all?profiles:[p]).map(item=>clean({...item,photo:withPhoto?item.photo:''}))
    const packet=all?{version:2,profiles:selection,slot}:{version:1,profile:selection[0]}
    try{
      const dialog=await window.electronAPI.dialog.saveFile({
        title:'导出自定义风格',defaultPath:all?'oOo-全部风格.json':'oOo-'+(p.name.replace(/[\\/:*?"<>|]/g,'_')||'风格')+'.json',
        filters:[{name:'oOo 风格',extensions:['json']}]
      })
      if(dialog.canceled||!dialog.filePath)return
      if(!/\.json$/i.test(dialog.filePath))throw Error()
      const bytes=new TextEncoder().encode(JSON.stringify(packet,null,2))
      let text=''
      for(let offset=0;offset<bytes.length;offset+=16384)text+=String.fromCharCode(...bytes.subarray(offset,offset+16384))
      const result=await window.electronAPI.file.writeBase64(dialog.filePath,btoa(text))
      if(!result.success)throw Error()
      setNotice('已导出 '+selection.length+' 个风格'+(selection.some(item=>item.photo)?'，包含壁纸。':'，不含壁纸。'))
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
        if(item.photo){
          if(!profile.photo)throw Error()
          const photo=new Image()
          photo.src=profile.photo
          await photo.decode()
          if(photo.naturalWidth>1440||photo.naturalHeight>1440)throw Error()
        }
        if(!profile.photo&&profile.texture==='photo')profile.texture='plain'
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
  const wallpaper=async(file:File)=>{
    try{
      if(!/^image\/(png|jpeg|webp)$/.test(file.type)||file.size>16000000)throw Error()
      const bitmap=await createImageBitmap(file)
      const canvas=document.createElement('canvas'),scale=Math.min(1,1440/Math.max(bitmap.width,bitmap.height))
      canvas.width=Math.max(1,Math.round(bitmap.width*scale))
      canvas.height=Math.max(1,Math.round(bitmap.height*scale))
      canvas.getContext('2d')!.drawImage(bitmap,0,0,canvas.width,canvas.height)
      bitmap.close()
      const photo=canvas.toDataURL('image/jpeg',.78)
      if(photo.length>900000)throw Error()
      if(useDesign.getState().profiles[index]!==p)return
      edit({texture:'photo',photo});setError('')
    }catch{setError('请使用较小的 JPG、PNG 或 WebP 图片。')}
  }
  const panel=<section className={'custom-editor'+(wide?' studio-wide':'')} aria-label="自定义风格">
    <div className="ce-head">
      <button type="button" className="ce-title" aria-expanded={open} onClick={()=>{setOpen(!open);setWide(false)}}>
        <Palette size={18}/> 自定义风格 <ChevronDown size={14}/>
      </button>
      <div className="studio-actions">
      <button type="button" className="studio-expand" onClick={()=>{setOpen(true);setWide(!wide)}}>{wide?<Minimize2 size={15}/>:<Maximize2 size={15}/>}{wide?'收起预览':'打开设计室'}</button>
      <button type="button" className={'glass-switch '+(enabled?'on':'')} role="switch" aria-label="启用自定义风格" aria-checked={enabled}
        onClick={()=>{update({enabled:!enabled});if(!enabled)setOpen(true)}}><span/></button></div>
    </div>
    <p>{enabled?'当前方案已应用，修改会自动保存。':'在设计室里预览和编辑，打开右侧开关即可应用。'}</p>
    {failed&&<p role="alert">本次调整仅临时生效，无法写入本地设置。</p>}
    {open&&<>
      <div className="ce-row">
        <select aria-label="我的方案" value={slot} onChange={e=>{setDeleting(false);update({slot:Number(e.target.value)})}}>
          {profiles.map((item,i)=><option key={i} value={i}>{i+1} · {item.name||'未命名'}</option>)}
        </select>
        <input aria-label="方案名称" maxLength={24} type="text" value={p.name} onChange={e=>edit({name:e.target.value})}/>
        <button type="button" onClick={()=>add({...defaults(),name:'新风格 '+(profiles.length+1)})}><Plus size={14}/>新建</button>
        <button type="button" onClick={()=>add({...p,name:(p.name.slice(0,20)+' 副本')})}><Copy size={14}/>复制</button>
        <button type="button" disabled={profiles.length===1} onClick={()=>setDeleting(!deleting)}><Trash2 size={14}/>删除</button>
      </div>
      {deleting&&<div className="ce-row">删除当前方案？
        <button type="button" onClick={()=>{update({profiles:profiles.filter((_,i)=>i!==index),slot:0});setDeleting(false)}}>确认删除</button>
        <button type="button" onClick={()=>setDeleting(false)}>取消</button></div>}
      <div className="ce-row">
        <label className="ce-file"><Upload size={13}/> 导入<input type="file" accept=".json" onChange={e=>{const f=e.target.files?.[0];if(f)void importStyle(f);e.target.value=''}}/></label>
        <button type="button" onClick={()=>void exportStyle(false)}><Download size={13}/> 导出当前</button>
        <button type="button" onClick={()=>void exportStyle(true)}><Download size={13}/> 导出全部</button>
        {profiles.some(v=>v.photo)&&<label><input type="checkbox" checked={withPhoto} onChange={e=>setWithPhoto(e.target.checked)}/> 包含所选方案的壁纸</label>}
        <button type="button" onClick={()=>edit({...defaults(),name:p.name})}><RotateCcw size={13}/> 恢复参数</button>
      </div>
      {notice&&!error&&<p role="status">{notice}</p>}
      {error&&<p role="alert">{error}</p>}
      <div className="studio-body">
      <DesignPreview profile={p} mode={mode} changeMode={setMode}/>
      <div className="studio-controls">
      <div className="studio-legend">{mode==='dark'?'深色':'浅色'}配色 · 两套配色独立保存</div>
      <div className="ce-swatches">{keys(colors).map(k=><label key={k}><input type="color" value={c[k]} onChange={e=>edit({[mode]:{...c,[k]:e.target.value}})}/>{colors[k]}</label>)}</div>
      <div className="ce-row">背景{keys(textures).map(k=><button type="button" key={k} aria-pressed={p.texture===k} onClick={()=>edit({texture:k})}>{textures[k]}</button>)}</div>
      <div className="ce-row">
        <label className="ce-file"><Upload size={14}/> 选择本地壁纸<input type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];if(f)void wallpaper(f);e.target.value=''}}/></label>
        {p.photo&&<button type="button" onClick={()=>edit({photo:'',texture:'plain'})}>移除壁纸</button>}
        <button type="button" aria-pressed={p.tail} onClick={()=>edit({tail:!p.tail})}>非对称气泡</button>
        <button type="button" aria-pressed={p.flat} onClick={()=>edit({flat:!p.flat})}>无阴影</button>
      </div>
      <div className="ce-row">字体{keys(fonts).map(k=><button type="button" key={k} aria-pressed={p.font===k} onClick={()=>edit({font:k})}>{fonts[k]}</button>)}</div>
      <div className="ce-sliders">{keys(ranges).map(k=>{
        const [label,min,max]=ranges[k]
        return <label key={k}>{label}<input type="range" aria-label={label} min={min} max={max} value={p[k]} onChange={e=>edit({[k]:Number(e.target.value)})}/><output>{p[k]}{['width','opacity','border','shadow','avatar','leading','midpoint','veil','offset'].includes(k)?'%':k==='angle'?'°':k==='weight'?'':'px'}</output></label>
      })}</div>
      </div></div>
    </>}
  </section>
  return wide?createPortal(<dialog className="studio-dialog" aria-label="风格设计室" ref={node=>{if(node&&!node.open)node.showModal()}} onCancel={()=>setWide(false)}>{panel}</dialog>,document.body):panel
}

