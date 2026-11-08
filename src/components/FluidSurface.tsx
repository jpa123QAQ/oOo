import { type CSSProperties, type ReactNode } from 'react'
import LiquidGlass from './LiquidGlass'
import { useGlassPointer } from './LiquidGlass/useGlassPointer'
import { useThemeStore } from '../stores/themeStore'

/** Pointer-local spring deformation, inspired by liquid-glass-web. No idle loop. */
export default function FluidSurface({children,className='',style,onClick}:{children:ReactNode;className?:string;style?:CSSProperties;onClick?:()=>void}){
  const enabled=useThemeStore(state=>state.glassEffectEnabled)
  const ref=useGlassPointer(enabled)
  return <div ref={ref} className={`fluid-surface ${className}`} style={style}>
    <LiquidGlass className="fluid-optics" cornerRadius={28} displacementScale={42} aberrationIntensity={.7} blurAmount={.03} surfaceHighlight onClick={onClick}>{children}</LiquidGlass>
  </div>
}
