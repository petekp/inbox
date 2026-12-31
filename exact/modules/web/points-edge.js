// The color around each picture, by the rule of `edgeColor` in `herdr/src/picture-edge.ts`.

const EDGE_SIDE = 64
const MAIN_SHARE = 0.3
const LEVELS = 16
const CLEAR_ALPHA = 128
const NAME_WAIT_MS = 1000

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

/** The color of each picture's edge, by its address, since reading it decodes the whole picture. */
const known = new Map()

function read(image) {
  if (known.has(image.src)) return
  try {
    known.set(image.src, edgeColor(borderOf(image)))
  } catch {
    known.set(image.src, '')
  }
}

function color(image) {
  image.dataset.drawn = ''
  if (!image.naturalWidth) return
  read(image)
  image.style.backgroundColor = known.get(image.src)
}

/** Safari draws the color some frames before the picture, so the color of a picture that just loaded waits for it. */
function colorLater(image) {
  image.dataset.drawn = ''
  requestAnimationFrame(() => requestAnimationFrame(() => color(image)))
}

// Safari shows a picture's name in its place until the picture is here.
const undrawn = document.createElement('style')
undrawn.textContent = '[data-testid^="sheet-"] img:not([data-drawn]){visibility:hidden}'
document.head.append(undrawn)

/** Gives each picture in `node` the color of its own edge around it, now and as it loads. */
export function colorEdges(node) {
  for (const image of node.querySelectorAll('img')) if (image.complete && image.src) color(image)
  // A picture whose file has gone never gets an address, so its name shows instead.
  setTimeout(() => {
    for (const image of node.querySelectorAll('img:not([src])')) image.dataset.drawn = ''
  }, NAME_WAIT_MS)
  const drawn = event => event.target.tagName === 'IMG' && colorLater(event.target)
  node.addEventListener('load', drawn, true)
  node.addEventListener('error', drawn, true)
}

/** Decodes the pictures of the question that is open in the list, so that its page opens with them drawn. */
export function pictureNear(event) {
  const image = event.target
  if (!image.closest?.('[data-testid="points-near"]')) return
  image.decode().then(
    () => read(image),
    () => undefined,
  )
}
