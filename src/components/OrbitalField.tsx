import { useEffect, useRef } from 'react'

/** ThreeUI orbital studies inspired depth field, with a bounded 2D renderer. */
export default function OrbitalField({ compact = false }: { compact?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!, context = canvas.getContext('2d')
    if (!context) return
    let frame = 0, last = 0, phase = 0, visible = true, width = 1, height = 1, destroyed = false
    const pointer = { x: 0, y: 0 }, reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let color = getComputedStyle(canvas).color
    const dots = Array.from({ length: compact ? 160 : 420 }, (_, i) => {
      const y = 1 - 2 * (i + .5) / (compact ? 160 : 420), angle = i * 2.399963
      return { x: Math.sqrt(1-y*y)*Math.cos(angle), y, z: Math.sqrt(1-y*y)*Math.sin(angle) }
    })
    const render = (time: number) => {
      frame = 0
      if (destroyed || !visible || document.hidden) return
      if (time-last >= 33 || reduced.matches) {
        phase += reduced.matches ? 0 : Math.min(50, time-last)*.00008; last = time
        const scale = Math.min(width,height)*.32, angle = phase+pointer.x*.25
        const sin = Math.sin(angle), cos = Math.cos(angle)
        context.clearRect(0,0,width,height)
        context.strokeStyle = color; context.fillStyle = color
        context.globalAlpha = .29
        for(let i=0;i<3;i++) {context.beginPath();context.ellipse(width/2,height/2,scale*(1.18+i*.12),scale*(.22+i*.17),angle+i*.65,0,Math.PI*2);context.stroke()}
        for(const p of dots) {
          const x=p.x*cos-p.z*sin,z=p.x*sin+p.z*cos,y=p.y+pointer.y*.12*x
          const perspective=2.8/(2.8-z*.4)
          context.globalAlpha=.21+(z+1)*.365
          context.beginPath();context.arc(width/2+x*scale*perspective,height/2+y*scale*perspective,z>.66?2:z>0?1.55:.87,0,Math.PI*2);context.fill()
        }
        context.globalAlpha=1
        canvas.dataset.frames=String(Number(canvas.dataset.frames||0)+1)
      }
      if (!reduced.matches) frame=requestAnimationFrame(render)
    }
    const resume = () => {cancelAnimationFrame(frame);frame=0;if(!document.hidden&&visible)frame=requestAnimationFrame(render)}
    const theme = new MutationObserver(() => { color = getComputedStyle(canvas).color; resume() })
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-interface-style', 'data-mode', 'data-theme', 'data-accent-theme'] })
    const resize = new ResizeObserver(([entry])=>{width=entry.contentRect.width;height=entry.contentRect.height;const dpr=Math.min(devicePixelRatio,1.5);canvas.width=Math.max(1,Math.round(width*dpr));canvas.height=Math.max(1,Math.round(height*dpr));context.setTransform(dpr,0,0,dpr,0,0);resume()})
    const intersection = new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;resume()})
    const move=(event:PointerEvent)=>{const r=canvas.getBoundingClientRect();pointer.x=(event.clientX-r.left)/Math.max(1,r.width)-.5;pointer.y=(event.clientY-r.top)/Math.max(1,r.height)-.5;if(reduced.matches)resume()}
    canvas.addEventListener('pointermove',move);document.addEventListener('visibilitychange',resume);reduced.addEventListener('change',resume);resize.observe(canvas);intersection.observe(canvas)
    return()=>{destroyed=true;cancelAnimationFrame(frame);resize.disconnect();intersection.disconnect();theme.disconnect();canvas.removeEventListener('pointermove',move);document.removeEventListener('visibilitychange',resume);reduced.removeEventListener('change',resume)}
  },[compact])
  return <canvas ref={ref} className="orbital-field" aria-hidden="true" data-render-budget="30fps"/>
}
