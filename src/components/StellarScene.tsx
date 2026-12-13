import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Pause, Play } from 'lucide-react'
import { createLens } from './stellarLens'

const scenes = [
  { name: '黑洞 · 吸积盘', id: 'blackhole', file: 'eclipse.webp' },
  { name: 'M31 · 仙女座星系', id: 'andromeda', file: 'andromeda.jpg' },
  { name: '船底座星云 · 宇宙悬崖', id: 'carina', file: 'carina.webp' }
]
const storage = 'ooo.starlight.'
function setting(key: string) {
  try { return localStorage.getItem(storage+key) } catch { return null }
}
function remember(key: string, value: string) {
  try { localStorage.setItem(storage+key, value) } catch { /* transient session */ }
}

export default function StellarScene() {
  const [index,setIndex]=useState(()=>Math.max(0,scenes.findIndex(s=>s.id===setting('view'))))
  const [paused,setPaused]=useState(()=>setting('pause')==='true')
  const [reduced,setReduced]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)').matches)
  const root=useRef<HTMLDivElement>(null)
  const lens=useRef<HTMLCanvasElement>(null)
  const timer=useRef(0)
  const pitch=useRef(.44)
  const scene=scenes[index]
  const [active,setActive]=useState(false)

  useEffect(()=>{
    const motion=matchMedia('(prefers-reduced-motion: reduce)')
    const host=root.current!
    let visible=false
    const sync=()=>{setReduced(motion.matches);setActive(visible&&!document.hidden)}
    const observer=new IntersectionObserver(entries=>{visible=entries[0].isIntersecting;sync()})
    observer.observe(host)
    document.addEventListener('visibilitychange',sync)
    motion.addEventListener('change',sync)
    return ()=>{
      observer.disconnect()
      motion.removeEventListener('change',sync)
      document.removeEventListener('visibilitychange',sync)
    }
  },[])

  // Keep a paused frame instead of destroying and re-creating the GL context.
  const animate=useRef(false)
  animate.current=!paused&&!reduced&&active
  useEffect(()=>{
    const canvas=lens.current
    if(!canvas || reduced) return
    let gl:WebGL2RenderingContext|null=null
    let ended=false, frame=0, last=0, previousPitch=.44
    const texture=new Image()
    texture.src='./starlight.webp'
    const stop=()=>{cancelAnimationFrame(frame);last=0;canvas.classList.remove('ready')}
    const lost=(event:Event)=>{event.preventDefault();stop();detach()}
    const start=async()=>{
      try {
        await texture.decode()
        if(ended)return
        gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,powerPreference:'low-power'})
        if(!gl)return
        const draw=createLens(gl,texture,canvas)
        const paint=(now:number)=>{
          if(ended)return
          if(!last || (animate.current && now-last>=32)){
            timer.current+=last ? Math.min(80,now-last)/1000 : 0
            last=now
            previousPitch+=(pitch.current-previousPitch)*.065
            draw(timer.current,previousPitch)
            canvas.classList.add('ready')
          }
          if(animate.current)frame=requestAnimationFrame(paint)
        }
        const resume=()=>{
          cancelAnimationFrame(frame)
          last=0
          if(animate.current || !canvas.classList.contains('ready'))frame=requestAnimationFrame(paint)
        }
        canvas.addEventListener('starlight-play',resume)
        detach=()=>canvas.removeEventListener('starlight-play',resume)
        resume()
      } catch { stop() }
    }
    let detach=()=>{}
    canvas.addEventListener('webglcontextlost',lost)
    canvas.addEventListener('webglcontextrestored',start)
    void start()
    return ()=>{
      ended=true;stop();detach()
      canvas.removeEventListener('webglcontextlost',lost)
      canvas.removeEventListener('webglcontextrestored',start)
      gl?.getExtension('WEBGL_lose_context')?.loseContext()
    }
  },[index,reduced])
  useEffect(()=>{lens.current?.dispatchEvent(new Event('starlight-play'))},[active,paused])
  function step(by:number){
    const next=(index+by+scenes.length)%scenes.length
    setIndex(next);remember('view',scenes[next].id)
  }

  return <div className="stellar-scene" ref={root} data-view={scene.id} data-motion={!paused&&active&&!reduced}
    onPointerMove={e=>{const rect=e.currentTarget.getBoundingClientRect();pitch.current=.12+.8*(e.clientY-rect.top)/rect.height}}
    onPointerLeave={()=>{pitch.current=.44}}>
    <div className="stellar-picture" key={scene.id} aria-hidden="true">
      <img src={'./'+scene.file} alt="" draggable={false}/>
      {index===0&&!reduced&&<canvas ref={lens}/>}
      <div className="stellar-grains"/>
    </div>
    <div className="stellar-choices" role="group" aria-label="首页星空">
      <span aria-live="polite">{scene.name}</span>
      <button type="button" aria-label="上一个星域" title="上一个星域" onClick={()=>step(-1)}><ChevronLeft/></button>
      {!reduced&&<button type="button" aria-label={paused?'播放星空':'暂停星空'} title={paused?'播放星空':'暂停星空'} onClick={()=>{remember('pause',String(!paused));setPaused(!paused)}}>{paused?<Play/>:<Pause/>}</button>}
      <button type="button" aria-label="下一个星域" title="下一个星域" onClick={()=>step(1)}><ChevronRight/></button>
    </div>
  </div>
}
