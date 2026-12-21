// The same optical parameters drive the app preview, native panel and both
// streaming renderers. All lengths are CSS pixels at the default strength.
export const notificationStyles = ['liquid', 'frost', 'crystal', 'pearl', 'aurora', 'ink'] as const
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
  sceneBlur: number
  optics: Readonly<Optics>
  veil: readonly [number, number] // minimum opacity on light and dark scenes
}>

export const notificationMaterials: Record<NotificationStyle, NotificationMaterial> = {
  liquid: {
    name: '液态玻璃', description: '清透的弧面，边缘高光随指针流动。', sceneBlur: 1, veil: [.045, .055],
    optics: { cornerRadius: 24, displacementScale: 70, aberrationIntensity: .7, saturation: 114, blurSigma: 2 }
  },
  frost: {
    name: '毛玻璃', description: '柔化背景细节，让文字更醒目。', sceneBlur: 17, veil: [.43, .46],
    optics: { cornerRadius: 21, displacementScale: 0, aberrationIntensity: 0, saturation: 128, blurSigma: 9 }
  },
  crystal: {
    name: '晶体', description: '冷调切面，在转角处折出细微的彩光。', sceneBlur: .55, veil: [.065, .085],
    optics: { cornerRadius: 17, displacementScale: 66, aberrationIntensity: 2.8, saturation: 121, blurSigma: 1.6 }
  },
  pearl: {
    name: '珍珠', description: '温润的珠光，随明暗切换为象牙白或烟紫色。', sceneBlur: 12, veil: [.48, .52],
    optics: { cornerRadius: 26, displacementScale: 18, aberrationIntensity: .25, saturation: 77, blurSigma: 7 }
  },
  aurora: {
    name: '极光', description: '轻盈的蓝紫色光晕，沿边缘缓缓流动。', sceneBlur: 6, veil: [.21, .28],
    optics: { cornerRadius: 24, displacementScale: 44, aberrationIntensity: 1.45, saturation: 145, blurSigma: 4 }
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
