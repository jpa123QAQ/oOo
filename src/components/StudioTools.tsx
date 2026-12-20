import {useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {X} from 'lucide-react'

export function StudioColor({title,value,change}:{title:string,value:string,change:(s:string)=>void}){
  const trigger=useRef<HTMLButtonElement>(null),box=useRef<HTMLDivElement>(null)
  const [open,set]=useState(false),[draft,text]=useState(value)
  useEffect(()=>text(value),[value])
  useLayoutEffect(()=>{
    if(!open)return
    const align=()=>{
      if(!box.current||!trigger.current)return
      const r=trigger.current.getBoundingClientRect(),b=box.current
      b.style.left=Math.max(10,Math.min(r.left,innerWidth-b.offsetWidth-10))+'px'
      b.style.top=Math.max(10,Math.min(innerHeight-b.offsetHeight-10,r.bottom+b.offsetHeight+18<innerHeight?r.bottom+8:r.top-b.offsetHeight-8))+'px'
    }
    const outside=(e:PointerEvent)=>{if(!box.current?.contains(e.target as Node)&&!trigger.current?.contains(e.target as Node))set(false)}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();set(false);trigger.current?.focus()}}
    align();box.current?.querySelector('input')?.focus({preventScroll:true})
    window.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',key,true)
    window.addEventListener('scroll',align,true);window.addEventListener('resize',align)
    return ()=>{window.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key,true);window.removeEventListener('scroll',align,true);window.removeEventListener('resize',align)}
  },[open])
  const channels=[1,3,5].map(i=>parseInt(value.slice(i,i+2),16))
  const tint=(i:number,n:number)=>'#'+channels.map((x,k)=>(k===i?n:x).toString(16).padStart(2,'0')).join('')
  return <><button type="button" className="studio-chip" aria-label={title} aria-expanded={open} ref={trigger} onClick={()=>{text(value);set(!open)}} style={{'--chip':value} as React.CSSProperties}/>
    {open&&createPortal(<div ref={box} className="studio-ink" role="dialog" aria-label={title+'调色'} onClick={e=>e.stopPropagation()}>
      <header><strong>{title}</strong><button type="button" aria-label="完成调色" onClick={()=>{set(false);trigger.current?.focus()}}><X size={15}/></button></header>
      <section><i style={{background:value}}/><input aria-label="十六进制颜色" spellCheck={false} value={draft} maxLength={7} onChange={e=>{const x=e.target.value;text(x);if(/^#?[a-f0-9]{6}$/i.test(x))change('#'+x.replace('#',''))}} onBlur={()=>text(value)}/></section>
      <div>{['#101523','#283551','#506281','#99b7e8','#e9effa','#faf6ef','#f2bdab','#c698af','#9887c4','#729d9c'].map(c=><button key={c} aria-label={c} type="button" style={{backgroundColor:c}} onClick={()=>change(c)}/>)}</div>
      {channels.map((n,i)=><label key={i}>{'RGB'[i]}<input type="range" aria-label={'RGB'[i]} min={0} max={255} value={n} onChange={e=>change(tint(i,+e.target.value))} style={{background:'linear-gradient(to right,'+tint(i,0)+','+tint(i,255)+')'}}/><output>{n}</output></label>)}
    </div>,document.body)}</>
}

let opening:Promise<IDBDatabase>|undefined
async function mediaDB(){
  const db=await (opening??=new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open('ooo-wallpapers',1)
    r.onupgradeneeded=()=>r.result.createObjectStore('files')
    r.onsuccess=()=>resolve(r.result)
    r.onerror=()=>{opening=undefined;reject(r.error)}
  }))
  return db
}
// Collect unused assets on next launch, after the undo session has ended.
export async function tidyWallpapers(keep:Set<string>){
  const db=await mediaDB()
  const tx=db.transaction('files','readwrite')
  const cur=tx.objectStore('files').openCursor()
  cur.onsuccess=()=>{
    const item=cur.result
    if(!item)return
    if(!keep.has('motion:'+item.key)&&!keep.has('still:'+item.key)&&item.value.lastModified && item.value.lastModified<Date.now()-86400000)item.delete()
    item.continue()
  }
}
async function media(key:string,file?:Blob){
  const db=await mediaDB()
  return new Promise<Blob>((resolve,reject)=>{
    const tx=db.transaction('files',file?'readwrite':'readonly')
    const store=tx.objectStore('files'),req=file?store.put(file,key):store.get(key)
    tx.oncomplete=()=>resolve(file||req.result)
    tx.onabort=()=>reject(tx.error)
  })
}
// Module JPEGs share the same blob store as motion files. Storing only a
// reference in the profile avoids exhausting localStorage across modules.
export async function storeStill(data:string){
  if(!data.startsWith('data:image/jpeg;base64,'))return data
  const id=crypto.randomUUID()
  const raw=atob(data.slice(data.indexOf(',')+1))
  await media(id,new File([Uint8Array.from(raw,s=>s.charCodeAt(0))],'wallpaper.jpg',{type:'image/jpeg'}))
  return 'still:'+id
}
export async function readStill(ref:string){
  const blob=await media(ref.slice(6))
  if(!blob||blob.type!=='image/jpeg')throw Error('wallpaper')
  return new Promise<string>((ok,no)=>{
    const reader=new FileReader()
    reader.onload=()=>ok(String(reader.result))
    reader.onerror=()=>no(reader.error)
    reader.readAsDataURL(blob)
  })
}
export async function saveMotion(file:File){
  if(file.size>100*1024*1024)throw Error('size')
  const video=file.type==='video/mp4',url=URL.createObjectURL(file)
  const el=video?document.createElement('video'):new Image()
  try{
    await new Promise<void>((ok,no)=>{
      const t=setTimeout(()=>no(Error('decode')),10000)
      el.onload=el.onloadeddata=()=>{clearTimeout(t);ok()}
      el.onerror=()=>{clearTimeout(t);no(Error('decode'))}
      if(el instanceof HTMLVideoElement){el.muted=true;el.preload='auto'}
      el.src=url
    })
    const w=el instanceof HTMLVideoElement?el.videoWidth:el.naturalWidth,h=el instanceof HTMLVideoElement?el.videoHeight:el.naturalHeight
    if(!w||!h||w*h>9000000)throw Error('resolution')
    const id=crypto.randomUUID()
    await media(id,new File([file],'wallpaper',{type:file.type}))
    return id
  }finally{el.removeAttribute('src');if(el instanceof HTMLVideoElement)el.load();URL.revokeObjectURL(url)}
}
export function MotionLayer({id}:{id:string}){
  const [src,set]=useState(''),[video,kind]=useState(false),[error,fail]=useState(false)
  const player=useRef<HTMLVideoElement>(null)
  useEffect(()=>{
    let active=true,url=''
    set('');fail(false)
    if(id)media(id).then(file=>{if(active){kind(file.type==='video/mp4');url=URL.createObjectURL(file);set(url)}}).catch(()=>{if(active)fail(true)})
    return ()=>{active=false;if(url)URL.revokeObjectURL(url)}
  },[id])
  useEffect(()=>{
    const v=player.current
    if(!src||!v)return
    const sync=()=>{if(document.hidden)v.pause();else void v.play().catch(()=>{})}
    sync();document.addEventListener('visibilitychange',sync)
    return ()=>document.removeEventListener('visibilitychange',sync)
  },[src])
  if(error)return <small className="motion-error">壁纸不可用，请重新导入</small>
  return src?<div className="studio-motion" aria-hidden="true">{video?<video ref={player} muted autoPlay loop playsInline disablePictureInPicture src={src} onError={()=>fail(true)}/>:<img alt="" src={src} onError={()=>fail(true)}/>}</div>:null
}