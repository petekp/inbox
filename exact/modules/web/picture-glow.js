// The colors a picture gives the page behind it, read from a copy of 64 by 64 pixels.

const SIDE = 64
const BLUR = 5
const LIGHT = 0.05
const SATURATION = 1.25
export const LIGHT_GROUND = 'rgb(245 245 245)'
const DARK_GROUND = 'rgb(28 28 28)'

const linear = Float32Array.from({ length: 256 }, (_, n) => {
  const c = n / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
})
const encoded = light => 255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * light ** (1 / 2.4) - 0.055)

/** A small copy, which the browser makes off the main thread. Null when it cannot read the whole picture. */
export const smallCopyOf = image =>
  createImageBitmap(image, { resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: 'medium' }).catch(() => null)

export function pixelsOf(image) {
  const canvas = document.createElement('canvas')
  canvas.width = SIDE
  canvas.height = SIDE
  const drawing = canvas.getContext('2d', { willReadFrequently: true })
  drawing.drawImage(image, 0, 0, SIDE, SIDE)
  return drawing.getImageData(0, 0, SIDE, SIDE).data
}

/** How much of the picture has any ink, from 0 to 1. */
export const inkShare = pixels => pixels.filter((n, i) => i % 4 === 3 && n > 0).length / (SIDE * SIDE)

/**
 * A picture that one can see through stands on a light ground, or its dark ink is lost on the page. One with light ink
 * stands on a dark ground.
 */
export function groundOf(pixels) {
  let clear = 0
  let ink = 0
  let light = 0
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3]
    if (alpha < 128) clear++
    ink += alpha
    light += ((0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2]) * alpha) / 255
  }
  const isSeeThrough = clear * 50 > SIDE * SIDE
  if (!isSeeThrough) return ''
  return ink > 0 && light / ink > 0.6 ? DARK_GROUND : LIGHT_GROUND
}

/** Averages each row or column of `from` into `to`, where the next place is `step` numbers on and the next line `line`. */
function blurLines(from, to, step, line) {
  const wide = BLUR * 2 + 1
  for (let y = 0; y < SIDE; y++) {
    const at = x => from[y * line + Math.max(0, Math.min(SIDE - 1, x)) * step]
    let sum = 0
    for (let x = -BLUR; x <= BLUR; x++) sum += at(x)
    for (let x = 0; x < SIDE; x++) {
      to[y * line + x * step] = sum / wide
      sum += at(x + BLUR + 1) - at(x - BLUR)
    }
  }
}

function blurred(channel) {
  let [here, next] = [channel, new Float32Array(channel.length)]
  for (let pass = 0; pass < 3; pass++) {
    blurLines(here, next, 1, SIDE)
    blurLines(next, here, SIDE, 1)
  }
  return here
}

/** A dark, blurred copy of the picture. The share is of light, so white words can be read on a white picture's copy. */
export function glowOf(pixels) {
  const count = SIDE * SIDE
  const channels = [0, 1, 2].map(c =>
    blurred(Float32Array.from({ length: count }, (_, i) => (linear[pixels[i * 4 + c]] * pixels[i * 4 + 3]) / 255)),
  )
  const image = new ImageData(SIDE, SIDE)
  for (let i = 0; i < count; i++) {
    const [r, g, b] = channels.map(channel => channel[i])
    const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b
    const colors = [r, g, b].map(c => encoded(Math.max(0, Math.min(1, gray + (c - gray) * SATURATION)) * LIGHT))
    image.data.set([...colors, 255], i * 4)
  }
  const canvas = document.createElement('canvas')
  canvas.width = SIDE
  canvas.height = SIDE
  canvas.getContext('2d').putImageData(image, 0, 0)
  return canvas
}
