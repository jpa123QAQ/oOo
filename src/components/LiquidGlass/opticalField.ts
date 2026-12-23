import type { LensDisplacementMap } from './lensDisplacementMap'

export type OpticalCut = 'meniscus' | 'faceted'

/** Geometry only. No desktop pixels, notification payloads or pointer positions. */
export interface OpticalField {
    w: number
    h: number
    width: number
    height: number
    scale: number
    rays: Uint8ClampedArray
    rim: Uint8ClampedArray
}

const fields = new Map<string, OpticalField>()
const svgMaps = new WeakMap<OpticalField, LensDisplacementMap>()
const clamp = (v: number) => Math.max(0, Math.min(v, 1))
const sq = (x: number) => x * x
const lobe = (x: number) => 1 / (1 + x * x)

// tan(i - t) for a normally viewed surface. Snell's law supplies sin(t).
function bend(sinI: number, ior: number) {
    const sinT = sinI / ior
    const cosI = Math.sqrt(1 - sinI * sinI)
    const cosT = Math.sqrt(1 - sinT * sinT)
    return (sinI * cosT - cosI * sinT) / (cosI * cosT + sinI * sinT)
}

/**
 * One field for SVG and WebGL, and a matching transparent reflection plate
 * for all compositors (including the native one). Distances use CSS pixels.
 * Only the bevel is shaded. Reusing the field avoids tracking the pointer
 * with a JS raster pass, or allocating surfaces for each desktop frame.
 */
export function getOpticalField(width: number, height: number, radius: number, cut: OpticalCut): OpticalField | null {
    if (![width, height, radius].every(Number.isFinite) || width < 1 || height < 1) return null
    const halfW = width / 2, halfH = height / 2
    const r = Math.max(0, Math.min(radius, halfW, halfH))
    const key = [width, height, r, cut].join(':')
    const cached = fields.get(key)
    if (cached) {
        fields.delete(key)
        fields.set(key, cached)
        return cached
    }

    const density = Math.min(1.5, 640 / width, 192 / height)
    const w = Math.max(1, Math.round(width * density))
    const h = Math.max(1, Math.round(height * density))
    const rays = new Uint8ClampedArray(w * h * 4)
    const rim = new Uint8ClampedArray(rays.length)
    const crystal = cut === 'faceted'
    const step = Math.PI / 6
    const band = Math.min(crystal ? 10 : 16, halfH * .48, halfW * .48)
    const scale = Math.min(14, band * 1.2)
    const rowStep = height / h, colStep = width / w
    // Neutral displacement with full alpha. The lighting plate
    // stays transparent in the open center, even for very small notifications.
    for (let i = 0; i < rays.length; i += 4) {
        rays[i] = rays[i + 1] = rays[i + 2] = 128
        rays[i + 3] = 255
    }
    for (let j = 0; j < h; j++) {
        const y = (j + .5) * rowStep - halfH
        const qy = Math.abs(y) - halfH + r, cy = Math.max(qy, 0)
        const sy = y > 0 ? 1 : -1
        for (let i = 0; i < w; i++) {
            const x = (i + .5) * colStep - halfW
            const qx = Math.abs(x) - halfW + r, cx = Math.max(qx, 0)
            if (cx === 0 && cy === 0 && Math.max(qx, qy) < r - band) continue
            const length = Math.sqrt(cx * cx + cy * cy)
            const d = r - length - Math.min(0, Math.max(qx, qy))
            if (d <= 0 || d >= band) continue
            const sx = x > 0 ? 1 : -1
            let nx = length ? sx * cx / length : qx > qy ? sx : 0
            let ny = length ? sy * cy / length : qx > qy ? 0 : sy
            const t = d / band
            const sign = sx * sy
            const u = x / halfW
            let shift: number, reflection: number, hue: number
            if (crystal) {
                // Long slanted kite cuts meet a three-plane fan at each
                // rounded end. The reverse edge faces the opposing light.
                const corner = cx > 0 && cy > 0
                const top = cy > 0 || (cx === 0 && qy >= qx)
                const angle = corner ? Math.atan2(cy, cx) : 0
                const sector = Math.floor(angle / step)
                const span = top ? (x + halfW - r) / Math.max(1, width - 2 * r) : (y + halfH - r) / Math.max(1, height - 2 * r)
                const a = top ? (sy > 0 ? 1 - span : span) : (sx > 0 ? span : 1 - span)
                const z = a + (t - .25) * (top ? .095 : .37)
                const lane = top ? (z < .14 ? 0 : z < .38 ? 1 : z < .73 ? 2 : z < .91 ? 3 : 4) : z < .55 ? 0 : 1
                const ridge = corner ? .29 : top ? .33 + .13 * Math.cos(a * 10.6 + .55) : .28 + .15 * a
                const inner = t > ridge
                const alternate = ((corner ? sector : lane) % 2 === 0) !== inner
                const tilt = alternate ? .29 : -.18
                if (corner) {
                    // Keep some curvature at the rounded girdle.
                    const normal = angle * .42 + (sector + (inner ? .42 : .56)) * step * .58
                    nx = sx * Math.cos(normal)
                    ny = sy * Math.sin(normal)
                } else if (top) nx = tilt * sy
                else ny = -tilt * sx
                const slope = inner ? (alternate ? .61 : .38) : (alternate ? .91 : .77)
                shift = band * 1.46 * bend(slope, 1.59) * clamp((1 - t) * 3.5)
                const bright = corner ? .27 : top ? .14 : .2
                const side = corner ? (.42 + .35 * Math.sin(angle * 4)) : .46 * lobe((a - .154) * 20) + .23 * lobe((a - .89) * 12)
                const facet = alternate ? bright + side * .57 : -bright * .77 + side * .25
                const seam = lobe((t - ridge) * band * 2.5)
                reflection = (facet * (inner ? .72 : 1) + (.12 + side * .34) * seam) * clamp((1 - t) * 2.75)
                reflection += lobe((d - .42) * 2.5) * (.48 + .32 * Math.cos(9 * u + sy))
                hue = (alternate ? 1 : -1) * (corner ? .58 : .41) * sign
            } else {
                // Rounded waterline: a steep first surface, a shallow return
                // and zero slope at the flat table. Glints follow the normal.
                const sinI = (1 - t) * (1 - .68 * t)
                const cosI = Math.sqrt(1 - sinI * sinI)
                const fresnel = .04 + .96 * (1 - cosI) ** 5
                shift = band * (1.12 * bend(sinI, 1.51) - .21 * sq(4 * t * (1 - t)))
                const incidence = -.52 * nx - .85 * ny
                const keyLight = Math.max(0, incidence) * lobe((u + .7) * 3)
                const returnLight = Math.max(0, -incidence) * lobe((u - .76) * 3)
                const glint = Math.max(keyLight, returnLight)
                const edge = lobe((d - .54) * 2.3)
                const bounce = lobe((d - (2.65 + 1.16 * incidence)) * 1.12)
                const side = Math.max(0, incidence * (y > 0 ? -1 : 1)) * lobe((Math.abs(u) - .76) * 4)
                reflection = (.21 + .93 * glint) * edge + fresnel * (1 - t)
                    + bounce * (.05 + .29 * glint + .17 * side) - (.16 + .23 * side) * lobe((d - 5.5) * .66) * (1 - t)
                hue = .19 * (ny + nx)
            }
            const k = (j * w + i) * 4
            // Inward rays stay in the backing texture, including the corners.
            rays[k] = 127.5 - 127.5 * nx * shift / scale
            rays[k + 1] = rays[k + 2] = 127.5 - 127.5 * ny * shift / scale
            const light = reflection > 0
            rim[k] = light ? 246 - 94 * hue : 12
            rim[k + 1] = light ? 250 + 43 * hue : 29
            rim[k + 2] = light ? 255 : 70
            rim[k + 3] = 255 * clamp(Math.abs(reflection))
        }
    }
    const field = { w, h, width, height, scale, rays, rim }
    fields.set(key, field)
    if (fields.size > 6) fields.delete(fields.keys().next().value!)
    return field
}

export function drawField(canvas: HTMLCanvasElement, field: OpticalField, layer: 'rays' | 'rim') {
    canvas.width = field.w
    canvas.height = field.h
    const ctx = canvas.getContext('2d')
    if (!ctx) return false
    const pixels = ctx.createImageData(field.w, field.h)
    pixels.data.set(field[layer])
    ctx.putImageData(pixels, 0, 0)
    return true
}

export function svgDisplacement(field: OpticalField): LensDisplacementMap | null {
    const cached = svgMaps.get(field)
    if (cached) return cached
    const canvas = document.createElement('canvas')
    if (!drawField(canvas, field, 'rays')) return null
    const result = { url: canvas.toDataURL(), maxScale: field.scale, width: field.width, height: field.height }
    svgMaps.set(field, result)
    return result
}
