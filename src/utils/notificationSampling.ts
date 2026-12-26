/** The caller owns one scratch row for all bands and frames. Float64 preserves
 * the same gamma-domain percentiles as sorting a JavaScript number array. */
export function summarizeBand(data: Uint8ClampedArray, band: number, lumas: Float64Array) {
  const count = lumas.length
  let r = 0, g = 0, b = 0
  for (let i = 0, offset = band * count * 4; i < count; i++, offset += 4) {
    r += data[offset]
    g += data[offset + 1]
    b += data[offset + 2]
    lumas[i] = 0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2]
  }
  lumas.sort()
  return {
    mean: [r / count, g / count, b / count] as const,
    darkTail: lumas[Math.floor(count * 0.15)],
    lightTail: lumas[Math.floor(count * 0.85)]
  }
}
