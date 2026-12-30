// The color around each picture, by the rule of `edgeColor` in `herdr/src/picture-edge.ts`.

const EDGE_SIDE = 64
const MAIN_SHARE = 0.3
const LEVELS = 16
const CLEAR_ALPHA = 128

function borderOf(image) {
  const canvas = document.createElement('canvas')
  canvas.width = EDGE_SIDE
  canvas.height = EDGE_SIDE
  const drawing = canvas.getContext('2d', { willReadFrequently: true })
  drawing.drawImage(image, 0, 0, EDGE_SIDE, EDGE_SIDE)
  const { data } = drawing.getImageData(0, 0, EDGE_SIDE, EDGE_SIDE)
  const pixels = []
  for (let i = 0; i < EDGE_SIDE * EDGE_SIDE; i++) {
    const x = i % EDGE_SIDE
    const y = Math.floor(i / EDGE_SIDE)
    const isBorder = x === 0 || y === 0 || x === EDGE_SIDE - 1 || y === EDGE_SIDE - 1
    if (isBorder) pixels.push([...data.subarray(i * 4, i * 4 + 4)])
  }
  return pixels
}

/** The color most of the picture's border has, else the border's mean. Empty for a see-through border. */
function edgeColor(border) {
  const solid = border.filter(p => p[3] >= CLEAR_ALPHA)
  if (solid.length < border.length / 2) return ''
  const byColor = new Map()
  for (const p of solid) {
    const key = p
      .slice(0, 3)
      .map(c => Math.floor(c / LEVELS))
      .join()
    byColor.set(key, [...(byColor.get(key) ?? []), p])
  }
  const main = [...byColor.values()].reduce((most, of) => (of.length > most.length ? of : most))
  const pixels = main.length >= solid.length * MAIN_SHARE ? main : solid
  const mean = [0, 1, 2].map(i => Math.round(pixels.reduce((sum, p) => sum + p[i], 0) / pixels.length))
  return `rgb(${mean.join(' ')})`
}

function color(image) {
  if (!image.naturalWidth) return
  try {
    image.style.backgroundColor = edgeColor(borderOf(image))
  } catch {
    image.style.backgroundColor = ''
  }
}

/** Gives each picture in `node` the color of its own edge around it, now and as it loads. */
export function colorEdges(node) {
  for (const image of node.querySelectorAll('img')) color(image)
  node.addEventListener('load', event => event.target.tagName === 'IMG' && color(event.target), true)
}
