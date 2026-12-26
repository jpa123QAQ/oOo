import { useThemeStore } from '../stores/themeStore'
import React, { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Avatar } from './Avatar'
import LiquidGlass, { type LiquidGlassBackdropImage } from './LiquidGlass'
import { useGlassPointer } from './LiquidGlass/useGlassPointer'
import { renderTextWithEmoji } from '../utils/renderTextWithEmoji'
import { notificationMaterials, normalizeNotificationStyle } from './LiquidGlass/notificationMaterial'
import './NotificationToast.scss'
import './NotificationMaterials.scss'

export interface NotificationData {
    id: string
    deliveryId?: string
    sessionId: string
    channel?: string
    insightRecordId?: string
    targetRoute?: string
    avatarUrl?: string
    title: string
    content: string
    timestamp: number
}

interface NotificationToastProps {
    data: NotificationData | null
    onClose: () => void
    onClick: (data: NotificationData) => void
    preview?: boolean
    scenePreview?: boolean
    duration?: number
    initialVisible?: boolean
    /** 回退管线的屏幕几何信息（含可选桌面快照），玻璃用它对齐折射采样 */
    backdropImage?: LiquidGlassBackdropImage
    /** 回退管线的屏幕实时视频流，就绪后折射随桌面实时更新；原生模式下为 null */
    backdropStream?: MediaStream | null
    /** 原生玻璃模式（Windows）：折射由主进程原生面板渲染，卡片背景透明 */
    nativeBackdrop?: boolean
    /** 退场动画开始的一刻触发（原生模式用来提前淡出原生面板） */
    onHideStart?: () => void
}

/**
 * 通知卡片：始终渲染为全局液态玻璃（LiquidGlass 兼容层），在独立通知窗口内展示。
 * 折射背景分两路：Windows 原生模式由主进程的原生面板在窗口下方实时渲染
 * （卡片内完全透明），原生不可用时回退为渲染层自采的桌面视频流
 */
export function NotificationToast({
    data,
    onClose,
    onClick,
    duration = 5000,
    initialVisible = false,
    preview = false,
    scenePreview = false,
    backdropImage,
    backdropStream,
    nativeBackdrop = false,
    onHideStart
}: NotificationToastProps) {
    const [isVisible, setIsVisible] = useState(initialVisible)
    const [currentData, setCurrentData] = useState<NotificationData | null>(data)
    const onHideStartRef = useRef(onHideStart)
    onHideStartRef.current = onHideStart

    const closeRef = useRef(onClose)
    const clickRef = useRef(onClick)
    closeRef.current = onClose
    clickRef.current = onClick
    const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const dismissing = useRef(false)
    const [hovered, setHovered] = useState(false)
    const dismiss = (open: boolean) => {
        if (dismissing.current || !data) return
        dismissing.current = true
        setIsVisible(false)
        onHideStartRef.current?.()
        const item = data, close = closeRef.current, click = clickRef.current
        exitTimer.current = setTimeout(() => {
            if (open) click(item)
            close()
        }, 300)
    }
    useEffect(() => {
        dismissing.current = false
        setHovered(false)
        setCurrentData(data)
        setIsVisible(Boolean(data))
        return () => { if (exitTimer.current) clearTimeout(exitTimer.current) }
    }, [data])
    useEffect(() => {
        if (!data || hovered || duration <= 0) return
        const timer = setTimeout(() => dismiss(false), duration)
        return () => clearTimeout(timer)
        // Callback refs avoid resetting the lifetime on unrelated parent renders.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data, hovered, duration])


    const skin = useThemeStore(state => normalizeNotificationStyle(state.notificationStyle))
    const material = notificationMaterials[skin]
    const { optics } = material
    const fluid = useThemeStore(state => state.glassEffectEnabled) && skin !== 'ink' && skin !== 'island'
    const source = preview ? 'preview' : nativeBackdrop ? 'native' :
        backdropStream || backdropImage?.dataUrl ? 'desktop' : 'fallback'
    // Scaling a native panel would detach it from its fixed screen backdrop.
    const glassRef = useGlassPointer(fluid && skin !== 'frost', nativeBackdrop ? 'none' : 'press')
    if (!currentData) return null

    const handleClose = (e: React.MouseEvent) => {
        e.stopPropagation()
        if (dismissing.current || !data) return
        dismissing.current = true
        setIsVisible(false)
        // A manual close belongs to this delivery. Notify the host before
        // a new delivery can unmount this card and cancel its exit timer.
        closeRef.current()
    }

    const handleClick = () => {
        dismiss(true)
    }

    return (
        <div ref={glassRef} data-notification-style={skin} data-source={source} className={`notification-toast-container ${nativeBackdrop ? 'native-material' : ''} ${isVisible ? 'visible' : ''}`} onMouseEnter={() => setHovered(true)} onMouseLeave={event => { if (!event.currentTarget.matches(':focus-within')) setHovered(false) }} onFocusCapture={() => setHovered(true)} onBlurCapture={event => { if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) setHovered(false) }}>
            <LiquidGlass
                cornerRadius={optics.cornerRadius}
                opaque={skin === 'ink'}
                padding="14px 16px"
                lensProfile="lens"
                opticalCut={material.cut}
                blurRadius={scenePreview ? material.sceneBlur : preview ? Math.max(7, material.sceneBlur) : optics.blurSigma * 2}
                saturation={optics.saturation}
                displacementScale={optics.displacementScale}
                aberrationIntensity={optics.aberrationIntensity}
                backdropImage={backdropImage}
                backdropStream={backdropStream}
                nativeBackdrop={nativeBackdrop}
                surfaceHighlight={fluid}
            >
                <div className="notification-content">
                    <button type="button" className="notification-open" onClick={handleClick} aria-label={`打开消息：${currentData.title}`}>
                    <div className="notification-avatar">
                        {preview ? <img src="./ooo-mark.svg" width={40} height={40} alt="" /> : <Avatar
                            src={currentData.avatarUrl}
                            name={currentData.title}
                            size={40}
                        />}
                    </div>
                    <div className="notification-text">
                        <div className="notification-header">
                            <span className="notification-title">{currentData.title}</span>
                            <span className="notification-time">
                                {new Date(currentData.timestamp * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </span>
                        </div>
                        <div className="notification-body">
                            {renderTextWithEmoji(currentData.content, 17)}
                        </div>
                    </div>
                    </button>
                    <button
                        type="button"
                        className="notification-close"
                        onPointerDown={event => {
                            if (event.button === 0 && event.isPrimary) {
                                event.currentTarget.setPointerCapture(event.pointerId)
                            }
                        }}
                        onClick={handleClose}
                        aria-label="关闭消息通知"
                    >
                        <X size={15} aria-hidden="true" />
                    </button>
                </div>
            </LiquidGlass>
        </div>
    )
}
