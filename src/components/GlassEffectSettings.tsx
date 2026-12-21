import { useEffect, useState } from 'react'
import { useThemeStore } from '../stores/themeStore'
import { normalizeGlassStrength } from '../utils/glassSettings'
import { normalizeNotificationStyle } from './LiquidGlass/notificationMaterial'
import './GlassEffectSettings.scss'

export function GlobalGlassController() {
  const {glassEffectEnabled,glassBlurStrength,setGlassEffectEnabled,setGlassBlurStrength}=useThemeStore()
  useEffect(()=>{
    let live=true
    let materialRequest = 0
    const loadMaterial = async () => {
      const id = ++materialRequest
      try {
        const raw = await window.electronAPI.config.get('notificationStyle')
        if (live && id === materialRequest) {
          const notificationStyle = normalizeNotificationStyle(raw)
          if (notificationStyle !== useThemeStore.getState().notificationStyle) {
            useThemeStore.setState({ notificationStyle })
          }
        }
      } catch { /* The theme store keeps the last local preference offline. */ }
    }
    void loadMaterial()
    const load=async()=>{try{const [enabled,strength]=await Promise.all([window.electronAPI.config.get('glassEffectEnabled'),window.electronAPI.config.get('glassBlurStrength')]);if(live){setGlassEffectEnabled(enabled!==false);setGlassBlurStrength(normalizeGlassStrength(strength))}}catch{/* Existing local appearance remains available offline. */}}
    void load()
    const remove=window.electronAPI?.config?.onChanged(({key})=>{
      if (key === 'notificationStyle') void loadMaterial()
      if (key === 'glassEffectEnabled' || key === 'glassBlurStrength') void load()
    })
    return()=>{live=false;remove?.()}
  },[setGlassEffectEnabled,setGlassBlurStrength])
  useEffect(()=>{
    document.documentElement.dataset.glass=glassEffectEnabled?'on':'off'
    document.documentElement.style.setProperty('--global-glass-blur',`${glassEffectEnabled?normalizeGlassStrength(glassBlurStrength)*.32:0}px`)
  },[glassEffectEnabled,glassBlurStrength])
  return null
}

export default function GlassEffectSettings() {
  const {glassEffectEnabled,glassBlurStrength,setGlassEffectEnabled,setGlassBlurStrength}=useThemeStore()
  const [error,setError]=useState('')
  const saveStrength=async(value:number)=>{try{await window.electronAPI.config.set('glassBlurStrength',normalizeGlassStrength(value));setError('')}catch{setError('强度未能保存，请重试')}}
  return <section className="global-glass-settings" aria-label="全局毛玻璃设置"><div className="glass-setting-heading"><div><h3>全局毛玻璃</h3><p>统一控制开始页、卡片、设置浮层和消息弹窗。</p></div><button type="button" role="switch" aria-label="全局毛玻璃" aria-checked={glassEffectEnabled} className={`glass-switch ${glassEffectEnabled?'on':''}`} onClick={async()=>{try{await window.electronAPI.config.set('glassEffectEnabled',!glassEffectEnabled);setGlassEffectEnabled(!glassEffectEnabled);setError('')}catch{setError('设置未能保存，请重试')}}}><span/></button></div>
    <label className="glass-strength"><span>模糊强度</span><input aria-label="毛玻璃模糊强度" type="range" min={0} max={100} value={glassBlurStrength} disabled={!glassEffectEnabled} onChange={e=>setGlassBlurStrength(Number(e.target.value))} onPointerUp={e=>void saveStrength(Number(e.currentTarget.value))} onKeyUp={e=>void saveStrength(Number(e.currentTarget.value))} onBlur={e=>void saveStrength(Number(e.currentTarget.value))}/><output>{glassBlurStrength}%</output></label>
    <div className="glass-strength-hints"><span>清透</span><span>柔雾</span></div>{error&&<p role="alert">{error}</p>}
  </section>
}
