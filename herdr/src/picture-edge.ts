/** The side of the small square copy whose border says a picture's edge color, in pixels. */
export const EDGE_SIDE = 64

/** The least share of the border that one color takes for it to stand for the whole edge. */
const MAIN_SHARE = 0.3

/** How many levels of a channel count as one color, so a soft gradient or noise still reads as one. */
const LEVELS = 16

/** The alpha under which a pixel counts as see-through. */
const CLEAR_ALPHA = 128

type Pixel = { r: number; g: number; b: number; a: number }

const byteAt = (hex: string, at: number): number => parseInt(hex.slice(at * 2, at * 2 + 2), 16)

const intAt = (hex: string, at: number): number =>
  byteAt(hex, at) | (byteAt(hex, at + 1) << 8) | (byteAt(hex, at + 2) << 16) | (byteAt(hex, at + 3) << 24)

/** The pixels of the border of the uncompressed BMP in `hex`, or none when it is not one. */
function borderOf(hex: string): Pixel[] {
  const isBmp = hex.startsWith('424d')
  const [start, width, height] = [intAt(hex, 10), intAt(hex, 18), Math.abs(intAt(hex, 22))]
  const bytes = byteAt(hex, 28) / 8
  const row = Math.ceil((width * bytes) / 4) * 4
  const isWhole = isBmp && (bytes === 3 || bytes === 4) && hex.length >= (start + row * height) * 2
  if (!isWhole) return []
  const pixels: Pixel[] = []
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1) {
      const isBorder = y === 0 || x === 0 || y === height - 1 || x === width - 1
      const at = start + y * row + x * bytes
      if (isBorder)
        pixels.push({
          b: byteAt(hex, at),
          g: byteAt(hex, at + 1),
          r: byteAt(hex, at + 2),
          a: bytes === 4 ? byteAt(hex, at + 3) : 255,
        })
    }

  return pixels
}

function meanOf(pixels: readonly Pixel[]): string {
  const channel = (of: (p: Pixel) => number) =>
    Math.round(pixels.reduce((sum, p) => sum + of(p), 0) / pixels.length)
      .toString(16)
      .padStart(2, '0')

  return `#${channel(p => p.r)}${channel(p => p.g)}${channel(p => p.b)}`
}

/**
 * The color around the picture whose small BMP copy `text` holds as hex: the one most of its border has, else the mean.
 * Null for a picture with a see-through border, and for text that holds no BMP.
 */
export function edgeColor(text: string): string | null {
  const border = borderOf(text.replace(/\s/g, '').toLowerCase())
  const solid = border.filter(p => p.a >= CLEAR_ALPHA)
  if (solid.length === 0 || solid.length < border.length / 2) return null
  const byColor = new Map<string, Pixel[]>()
  for (const p of solid) {
    const key = [p.r, p.g, p.b].map(c => Math.floor(c / LEVELS)).join()
    byColor.set(key, [...(byColor.get(key) ?? []), p])
  }
  const main = [...byColor.values()].reduce((most, of) => (of.length > most.length ? of : most))

  return meanOf(main.length >= solid.length * MAIN_SHARE ? main : solid)
}
