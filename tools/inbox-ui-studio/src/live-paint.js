import { channels } from './projection-colors.js'
import { sharedStyle } from './canonical.js'
import { named } from './workspace.js'

const transparent = new Uint8Array(1)

export function previewColor(key, value, mode) {
  if (!key || value === undefined) return null
  const { constant, kind } = named(key)
  if (kind === 'color') return channels(value)
  if (!constant.startsWith('SELECTED_FILL_SHARE.') && constant !== 'SUPPORTING_TEXT_SHARE') return null
  const { tones } = sharedStyle({})
  if (constant.startsWith('SELECTED_FILL_SHARE.'))
    return channels(tones.fadedOver(tones.THEME_TEXT[mode], tones.THEME_BACKGROUND[mode], value))
  if (constant === 'SUPPORTING_TEXT_SHARE')
    return channels(tones.fadedOver(tones.THEME_TEXT[mode], tones.MUTED_TEXT[mode], value))
  return null
}

// Estimate edge coverage for the live preview. The settled image always comes from the client renderer.
export function coverage(texture, image, key, from) {
  const areas = image.regions.get(key)?.filter(s => !s.fixed)
  if (!areas?.length) {
    texture.update(1, 1, transparent)
    return
  }
  const { width, height, bytes } = image
  const scale = width / 400
  const weights = new Uint8Array(width * height)
  for (const area of areas) {
    const left = Math.max(0, Math.floor((area.x - 1) * scale))
    const top = Math.max(0, Math.floor((area.y - 1) * scale))
    const right = Math.min(width, Math.ceil((area.x + area.w + 1) * scale))
    const bottom = Math.min(height, Math.ceil((area.y + area.h + 1) * scale))
    const [r, g, b] = area.ink ?? from
    const first = 4 * (top * width + left)
    const last = 4 * ((bottom - 1) * width + right - 1)
    const sameBackdrop =
      bytes[first] === bytes[last] && bytes[first + 1] === bytes[last + 1] && bytes[first + 2] === bytes[last + 2]
    const [br, bg, bb] = sameBackdrop || !area.under ? bytes.subarray(first, first + 3) : area.under
    const dr = r - br,
      dg = g - bg,
      db = b - bb
    const norm = dr * dr + dg * dg + db * db
    const flat = area.dir === 'surface' || norm < 16
    for (let y = top; y < bottom; y++) {
      for (let i = y * width + left; i < y * width + right; i++) {
        const j = i * 4
        const red = bytes[j],
          green = bytes[j + 1],
          blue = bytes[j + 2]
        let alpha
        if (flat) alpha = 1 - Math.max(Math.abs(red - r), Math.abs(green - g), Math.abs(blue - b)) / 16
        else {
          alpha = ((red - br) * dr + (green - bg) * dg + (blue - bb) * db) / norm
          const residual = Math.max(
            Math.abs(red - br - alpha * dr),
            Math.abs(green - bg - alpha * dg),
            Math.abs(blue - bb - alpha * db),
          )
          if (residual > 20) continue
        }
        if (alpha > 0) weights[i] = Math.max(weights[i], Math.min(255, Math.round(alpha * 255)))
      }
    }
  }
  texture.update(width, height, weights)
}

export const verticalKeys = new Set([
  'ITEM_GAP_PT',
  'ROW_PAD_PT',
  'LIST_GAP_PT',
  'SECTION_GAP_PT',
  'LIST_MARGIN_PT',
  'CHILD_GAP_PT',
  'HEAD_GAP_PT',
])

// Each adjacent pair of rows moves apart at the rate measured in that client.
// A two-byte offset per scan line translates the intervening text without scaling it.
export function rowOffsets(texture, image, key, change) {
  const bands = (image.regions.get(key) ?? [])
    .filter(s => !s.fixed && s.dir === 'y' && s.w >= 120 && s.per > 0)
    .sort((a, b) => a.y - b.y || b.h - a.h)
  if (!bands.length) {
    texture.update(1, 1, transparent)
    return
  }
  const data = new Uint8Array(2 * image.height)
  let end = -1,
    offset = 0,
    index = 0
  const write = value => {
    const code = 32768 + Math.round(value * 16)
    data[2 * index] = code & 255
    data[2 * index + 1] = code >> 8
    index++
  }
  const y = () => (index + 0.5) / 2
  for (const band of bands) {
    if (band.y < end) continue
    end = band.y + band.h
    const top = band.y + offset
    const delta = Math.max(-band.h, change * band.per)
    const height = band.h + delta
    while (index < image.height && y() < top) write(offset)
    while (index < image.height && y() < top + height) write(offset + ((y() - top) * delta) / height)
    offset += delta
  }
  while (index < image.height) write(offset)
  texture.update(2, image.height, data)
}
