import type { OpticalCut } from './opticalField'

// The same optical parameters drive the app preview, native panel and both
// streaming renderers. All lengths are CSS pixels at the default strength.
export const notificationStyles = ['liquid', 'frost', 'crystal', 'pearl', 'aurora', 'ink', 'island'] as const
export type NotificationStyle = typeof notificationStyles[number]

type Optics = {
  cornerRadius: number
  displacementScale: number
  aberrationIntensity: number
  saturation: number
  blurSigma: number
}
export type NotificationMaterial = Readonly<{
  name: string
  description: string
  cut?: OpticalCut
  sceneBlur: number
  optics: Readonly<Optics>
  veil: readonly [number, number] // minimum opacity on light and dark scenes
}>

export const notificationMaterials: Record<NotificationStyle, NotificationMaterial> = {
  liquid: {
    name: '液态玻璃', description: '柔润的弧面，光线沿边缘流转。', cut: 'meniscus', sceneBlur: .8, veil: [.045, .055],
    optics: { cornerRadius: 24, displacementScale: 78, aberrationIntensity: .82, saturation: 111, blurSigma: 1.6 }
  },
  frost: {
    name: '毛玻璃', description: '柔化背景细节，让文字更醒目。', sceneBlur: 17, veil: [.43, .46],
    optics: { cornerRadius: 21, displacementScale: 0, aberrationIntensity: 0, saturation: 128, blurSigma: 9 }
  },
  crystal: {
    name: '晶体', description: '通透的多面切割，转角折出细微的棱彩。', cut: 'faceted', sceneBlur: .45, veil: [.05, .065],
    optics: { cornerRadius: 17, displacementScale: 81, aberrationIntensity: 2.25, saturation: 116, blurSigma: 1.2 }
  },
  pearl: {
    name: '珍珠', description: '温润的珠光，随明暗切换为象牙白或烟紫色。', sceneBlur: 12, veil: [.48, .52],
    optics: { cornerRadius: 26, displacementScale: 18, aberrationIntensity: .25, saturation: 77, blurSigma: 7 }
  },
  aurora: {
    name: '极光', description: '轻盈的蓝紫色光晕，沿边缘缓缓流动。', sceneBlur: 6, veil: [.21, .28],
    optics: { cornerRadius: 24, displacementScale: 44, aberrationIntensity: 1.45, saturation: 145, blurSigma: 4 }
  },
  island: {
    name: '灵动岛', description: '屏幕顶部居中。悬停、轻点或长按展开，左右轻扫切换会话。', sceneBlur: 0, veil: [1, 1],
    optics: { cornerRadius: 22, displacementScale: 0, aberrationIntensity: 0, saturation: 100, blurSigma: 0 }
  },
  ink: {
    name: '墨色胶囊', description: '纯黑胶囊与细白字，不透出桌面背景。', sceneBlur: 0, veil: [1, 1],
    optics: { cornerRadius: 34, displacementScale: 0, aberrationIntensity: 0, saturation: 100, blurSigma: 0 }
  }
}
export const notificationMaterial = notificationMaterials.liquid
export function normalizeNotificationStyle(value: unknown): NotificationStyle {
  return typeof value === 'string' && notificationStyles.includes(value as NotificationStyle)
    ? value as NotificationStyle : 'liquid'
}
