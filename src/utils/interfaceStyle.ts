export type InterfaceStyle = 'default' | 'rhine-lab' | 'silicon' | 'gravity' | 'lens' | 'lattice' | 'overture' | 'internal-beyond' | 'orbital' | 'nocturne' | 'monograph' | 'liquid-glass' | 'moss' | 'sunset' | 'coast'
export const interfaceStyles: Array<{ id: InterfaceStyle; name: string; description: string; code: string }> = [
  { id: 'moss', name: '素庭', description: '暖白与银灰 · 克制的自然留白', code: '13 / STILL' },
  { id: 'sunset', name: '落日', description: '杏桃暖光 · 日常时光集', code: '14 / SUNSET' },
  { id: 'coast', name: '海盐', description: '蓝白潮汐 · 留白与呼吸', code: '15 / COAST' },
  { id: 'orbital', name: '星序', description: 'ThreeUI 灵感 · 可交互空间', code: '09 / ORBITAL' },
  { id: 'nocturne', name: '夜航', description: 'Linear 灵感 · 冷灰秩序', code: '10 / NOCTURNE' },
  { id: 'monograph', name: '白序', description: 'Vercel 灵感 · 黑白网格', code: '11 / MONOGRAPH' },
  { id: 'liquid-glass', name: '琉璃', description: '玫瑰粉白 · 液态折射', code: '12 / LIQUID' },
  { id: 'default', name: '默认', description: '经典布局 · 柔和配色', code: '01 / DEFAULT' },
  { id: 'rhine-lab', name: '莱茵生命', description: '暖灰终端 · 透明档案', code: '02 / RHINE' },
  { id: 'silicon', name: '硅光', description: '珊瑚紫渐变 · 柔软胶囊', code: '03 / SILICON' },
  { id: 'gravity', name: '引力', description: '星轨与金光 · 深空观测', code: '04 / GRAVITY' },
  { id: 'lens', name: '透镜', description: '冰蓝通透 · 悬浮玻璃', code: '05 / LENS' },
  { id: 'lattice', name: '点阵', description: '点阵蓝图 · 精密坐标', code: '06 / LATTICE' },
  { id: 'overture', name: '序曲', description: '奶油纸感 · 编辑式排版', code: '07 / OVERTURE' },
  { id: 'internal-beyond', name: '边界之外', description: 'Internal Beyond · 雾光玻璃', code: '08 / BEYOND' }
]
export function normalizeInterfaceStyle(value: unknown): InterfaceStyle {
  return interfaceStyles.some(style => style.id === value) ? value as InterfaceStyle : 'default'
}
