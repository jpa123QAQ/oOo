import DynamicIsland from '../components/DynamicIsland'
import IslandStandby from '../components/IslandStandby'
import type { LyricAnchor } from '../utils/islandLyrics'
import type { IslandStandby as Standby } from '../../shared/island'
import { useNotificationStream } from './useNotificationStream'
import { useEffect, useState, useRef } from 'react'
import { NotificationToast, type NotificationData } from '../components/NotificationToast'
import { notificationMaterials, normalizeNotificationStyle } from '../components/LiquidGlass/notificationMaterial'
import type { LiquidGlassBackdropImage } from '../components/LiquidGlass'
import {
    useNotificationAdaptiveTheme,
    useNotificationNativeAdaptiveTheme,
    getLayoutRect,
    NATIVE_BAND_IDS
} from './useNotificationAdaptiveTheme'
import '../components/NotificationToast.scss'
import './NotificationWindow.scss'
import { useThemeStore } from '../stores/themeStore'

// 同一份 renderer 文档内保持稳定，用于过滤 React StrictMode 的重复 ready；
// 页面全量重载会重新生成，使主进程能够恢复仍在展示的 active 通知。
const notificationRendererSessionId = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`

export default function NotificationWindow() {
    const skin = useThemeStore(state => normalizeNotificationStyle(state.notificationStyle))
    const material = notificationMaterials[skin]
    const [island, setIsland] = useState(false)
    const lyricAnchor = useRef<LyricAnchor | null>(null)
    const [standby, setStandby] = useState<Standby | null>(null)
    const [secondary, setSecondary] = useState<NotificationData | null>(null)
    const glassEnabled = useThemeStore(state => state.glassEffectEnabled) && skin !== 'ink' && skin !== 'island' && !island
    const glassStrength=useThemeStore(state=>state.glassBlurStrength)
    const [notification, setNotification] = useState<NotificationData | null>(null)
    const [prevNotification, setPrevNotification] = useState<NotificationData | null>(null)
    const [position, setPosition] = useState<string>('top-right')
    // 主进程随通知下发的屏幕几何信息（尺寸 + 窗口坐标）。
    // 回退管线（原生玻璃不可用时）用它把桌面视频流与屏幕逐像素对齐——
    // Electron 透明窗口内 backdrop-filter 采不到桌面，渲染层自采视频流是回退路径下唯一的折射来源
    const [backdrop, setBackdrop] = useState<LiquidGlassBackdropImage | undefined>(undefined)
    // 原生玻璃模式（Windows）：折射由主进程的原生面板在窗口下方提供，
    // 渲染层不开视频流、不渲染折射画布，只负责上报卡片几何与内容层
    const [nativeBackdrop, setNativeBackdrop] = useState(false)
    // 屏幕实时视频流（仅回退管线使用）：通知展示期间开启，玻璃折射随桌面实时更新；
    // 隐藏后释放采集。原生模式下始终为 null
    const [sourceId, setSourceId] = useState<string | null>(null)
    const stream = useNotificationStream(
        (notification || prevNotification) && glassEnabled && !nativeBackdrop ? sourceId : null
    )

    // 事件回调里需要读取"当前展示中"的通知作为过渡的旧通知，用 ref 避免重建监听
    const notificationRef = useRef<NotificationData | null>(null)
    const lastWasIsland = useRef(false)
    // 上次上报的窗口尺寸：重复上报会触发主进程 setSize，
    // 可见状态下反复设置尺寸会让 DWM 短暂拉伸旧帧缓冲，闪出一圈幽灵轮廓
    const lastSizeRef = useRef<{ width: number; height: number } | null>(null)

    useEffect(() => {
        const handleShow = (_event: any, data: any) => {
            if (data.deliveryId && data.deliveryId === notificationRef.current?.deliveryId) {
                window.electronAPI.notification?.received?.(data.deliveryId)
                return
            }
            const timestamp = Math.floor(Date.now() / 1000)
            const newNoti: NotificationData = {
                id: `noti_${timestamp}_${Math.random().toString(36).substr(2, 9)}`,
                deliveryId: data.deliveryId,
                sessionId: data.sessionId,
                channel: data.channel,
                insightRecordId: data.insightRecordId,
                targetRoute: data.targetRoute,
                title: data.title,
                content: data.content,
                timestamp: timestamp,
                avatarUrl: data.avatarUrl
            }

            if (data.position) {
                setPosition(data.position)
            }
            const frame = data.backdrop
            setBackdrop(old => {
                if (!frame) return undefined
                if (old && old.width === frame.width && old.height === frame.height &&
                    old.screenX === frame.winX && old.screenY === frame.winY) return old
                return { width: frame.width, height: frame.height, screenX: frame.winX, screenY: frame.winY }
            })
            setNativeBackdrop(Boolean(frame?.native))
            setSourceId(frame?.sourceId ?? null)

            setStandby(null)
            const previous = notificationRef.current
            const useIsland = data.island === true
            const sameMode = useIsland === lastWasIsland.current
            lastWasIsland.current = useIsland
            setIsland(useIsland)
            setSecondary(old => {
                if (!useIsland || !sameMode || !previous) return null
                if (previous.channel !== newNoti.channel || previous.sessionId !== newNoti.sessionId) return previous
                return old
            })
            setPrevNotification(useIsland || !sameMode ? null : previous)
            notificationRef.current = newNoti
            setNotification(newNoti)
            if (typeof data.deliveryId === 'string') {
                window.electronAPI.notification?.received?.(data.deliveryId)
            }
        }

        if (window.electronAPI) {
            const api = window.electronAPI.notification
            const remove = api?.onShow?.(handleShow)
            const unsubscribe = api?.onStandby?.(state => {
                if (state && !notificationRef.current) {
                    setSourceId(null)
                    setNativeBackdrop(false)
                    setBackdrop(undefined)
                    setIsland(true)
                }
                if (!state?.song) lyricAnchor.current = null
                setStandby(state)
            })
            api?.ready?.(notificationRendererSessionId)
            return () => { remove?.(); unsubscribe?.() }
        }
    }, [])

    // Clean up prevNotification after transition
    useEffect(() => {
        if (prevNotification) {
            const timer = setTimeout(() => {
                setPrevNotification(null)
            }, 400)
            return () => clearTimeout(timer)
        }
    }, [prevNotification])

    // 分区无级自适应：整卡驱动玻璃纱层方向与浓度，标题行/正文按各自背后区域
    // 的实际对比度连续取色（算法详见 useNotificationAdaptiveTheme）。
    // 流模式从视频帧采样；原生模式吃原生面板回读的亮度带事件
    useNotificationAdaptiveTheme(glassEnabled ? stream : null, backdrop, material)
    useNotificationNativeAdaptiveTheme(glassEnabled && nativeBackdrop, material)

    // 原生玻璃模式：卡片挂载后上报实测几何（窗口本地 CSS 像素 + 卡片本地亮度带），
    // 主进程据此创建/复用窗口下方的原生面板；参数与 LiquidGlass 的视觉参数一致
    useEffect(() => {
        if (island) return
        if (!glassEnabled) { if (notification?.deliveryId) window.electronAPI?.notification?.glassHide?.(notification.deliveryId); return }
        if (!nativeBackdrop || !notification) return
        // 同一条通知内的重复上报去重（双 rAF 首测 + 120ms 复测几何通常一致）：
        // 跳过后主进程不会白做 setBounds/setLumaBands/anchor 原生调用，
        // 也避免 setLumaBands 触发的一次带 GPU 同步等待的亮度补采。
        // 局部变量随 effect 重建，新通知（即使几何相同）必然重新上报以驱动面板 show
        let lastSent = ''
        const report = () => {
            const host = document.getElementById('notification-current')
            const glassEl = host?.querySelector<HTMLElement>('.liquid-glass')
            if (!glassEl) return
            const card = getLayoutRect(glassEl)
            if (card.width < 1 || card.height < 1) return
            const bands: Array<{ id: number; x: number; y: number; width: number; height: number }> = [
                { id: NATIVE_BAND_IDS.card, x: 0, y: 0, width: card.width, height: card.height }
            ]
            const bandEls: Array<[number, HTMLElement | null]> = [
                [NATIVE_BAND_IDS.title, host?.querySelector<HTMLElement>('.notification-header') ?? null],
                [NATIVE_BAND_IDS.body, host?.querySelector<HTMLElement>('.notification-body') ?? null]
            ]
            for (const [id, el] of bandEls) {
                if (!el) continue
                const rect = getLayoutRect(el)
                bands.push({ id, x: rect.left - card.left, y: rect.top - card.top, width: rect.width, height: rect.height })
            }
            const payload = {
                card: { x: card.left, y: card.top, width: card.width, height: card.height },
                bands,
                // CSS px → 物理 px 的换算系数（devicePixelRatio 已含页面缩放，
                // 主进程不能只用显示器 scaleFactor：缩放会随 file:// 域持久化）
                dpr: window.devicePixelRatio || 1,
                deliveryId: notification.deliveryId,
                ...material.optics,
                blurSigma: material.optics.blurSigma * glassStrength / 50
            }
            const key = JSON.stringify(payload)
            if (key === lastSent) return
            lastSent = key
            window.electronAPI?.notification?.glassRect?.(payload)
        }
        // 双 rAF 等首次布局落定后测量；120ms 复测一次，覆盖表情图/字体就绪导致的高度变化
        let raf2 = 0
        const raf1 = requestAnimationFrame(() => { raf2 = requestAnimationFrame(report) })
        const timer = setTimeout(report, 120)
        return () => {
            cancelAnimationFrame(raf1)
            cancelAnimationFrame(raf2)
            clearTimeout(timer)
        }
    }, [nativeBackdrop, notification, position, island, glassEnabled, glassStrength, material, backdrop?.screenY, backdrop?.screenX])

    const handleClose = (data: NotificationData) => {
        if (notificationRef.current?.id !== data.id) return
        notificationRef.current = null
        setNotification(null)
        setPrevNotification(null)
        setSecondary(null)
        window.electronAPI.notification?.close(data.deliveryId)
    }

    const handleClick = (data: NotificationData) => {
        if (!notification || notificationRef.current?.id !== notification.id) return
        if (notification.id !== data.id && (!island || data.id !== secondary?.id)) return
        if (data.targetRoute || data.channel === 'ai-insight') {
            window.electronAPI.notification?.click({
                sessionId: data.sessionId,
                channel: data.channel,
                insightRecordId: data.insightRecordId,
                targetRoute: data.targetRoute
            })
        } else {
            window.electronAPI.notification?.click(data.sessionId)
        }
        // The matching close callback hides this delivery after navigation.
    }

    // ResizeObserver runs after layout, before paint. Later font/image changes
    // also get a measurement without a fixed delay or a second fade-out IPC.
    useEffect(() => {
        if (island) { lastSizeRef.current = null; return }
        const root = document.getElementById('notification-root')
        if (!notification || !root || !window.electronAPI?.notification?.resize) return
        let sequence = 0
        const width = position === 'top-center' ? 280 : 344
        const observer = new ResizeObserver(([entry]) => {
            if (!entry || notificationRef.current?.id !== notification.id) return
            const height = Math.min(Math.ceil(entry.contentRect.height), 300)
            if (!height) return
            const last = lastSizeRef.current
            if (last && last.width === width && last.height === height) return
            const request = ++sequence
            lastSizeRef.current = { width, height }
            void window.electronAPI.notification.resize(height, notification.deliveryId).then(point => {
                if (request !== sequence || notificationRef.current?.id !== notification.id) return
                if (!point) { lastSizeRef.current = null; return }
                setBackdrop(old => !old || (old.screenX === point.screenX && old.screenY === point.screenY)
                    ? old : { ...old, ...point })
            }).catch(() => { if (request === sequence) lastSizeRef.current = null })
        })
        observer.observe(root)
        return () => {
            sequence++
            observer.disconnect()
        }
    }, [notification, position, island])

    if (standby && !notification) return (
        <div id="notification-island">
            <IslandStandby state={standby} lyricAnchor={lyricAnchor}
                onShortcut={route => window.electronAPI.notification.islandShortcut(standby.id, route)} />
        </div>
    )
    if (island && notification) return (
        <div id="notification-island">
            <DynamicIsland data={notification} secondary={secondary} onClick={handleClick}
                onClose={() => handleClose(notification)} />
        </div>
    )
    if (!notification && !prevNotification) return null

    return (
        <>
            <div
                id="notification-root"
                style={{
                    width: '100vw',
                    height: 'auto',
                    background: 'transparent',
                    position: 'relative', // Context for absolute children
                    overflow: 'hidden' // Prevent scrollbars during transition
                }}>

                {/* Previous Notification (Background / Fading Out) */}
                {prevNotification && (
                    <div
                        id="notification-prev"
                        inert
                        aria-hidden="true"
                        key={prevNotification.id}
                        className={position === 'top-center' ? 'anim-center' : ''}
                        style={{
                            position: 'absolute',
                            top: 0,
                            left: 0,
                            width: '100%',
                            zIndex: 1,
                            pointerEvents: 'none' // Disable interaction on old one
                        }}
                    >
                        <NotificationToast
                            key={prevNotification.id}
                            data={prevNotification}
                            onClose={() => { }} // No-op for background item
                            onClick={() => { }}
                            initialVisible={true}
                            backdropImage={backdrop}
                            backdropStream={stream}
                            nativeBackdrop={nativeBackdrop}
                        />
                    </div>
                )}

                {/* Current Notification (Foreground / Fading In) */}
                {notification && (
                    <div
                        id="notification-current"
                        key={notification.id}
                        className={position === 'top-center' ? 'anim-center' : ''}
                        style={{
                            position: 'relative', // Takes up space
                            zIndex: 2,
                            width: '100%'
                        }}
                    >
                        <NotificationToast
                            key={notification.id} // Ensure remount for animation
                            data={notification}
                            onClose={() => handleClose(notification)}
                            onClick={handleClick}
                            initialVisible={true}
                            backdropImage={backdrop}
                            backdropStream={stream}
                            nativeBackdrop={nativeBackdrop}
                            // 退场动画开始的一刻同步淡出原生面板（与卡片 0.3s 渐隐节奏匹配）
                            onHideStart={nativeBackdrop ? () => window.electronAPI?.notification?.glassHide?.(notification.deliveryId) : undefined}
                        />
                    </div>
                )}
            </div>
        </>
    )
}
