import { glowOf, groundOf, inkShare, pixelsOf } from './picture-glow.js'

const LEAST_SHARE = 0.25

/** A picture of a question's points, by the place of its file on this device. */
class PictureFile {
  constructor(src) {
    this.src = src
    this.name = src.split('/').at(-1)
    this.url = ''
    this.width = 0
    this.height = 0
    this.ground = ''
    this.glow = null
    this.isReady = false
    this.isBroken = false
    this.waiting = []
    this.#load()
  }

  /** Calls `then` once the picture can be drawn, or once it is known that it cannot. */
  settled(then) {
    if (this.isReady || this.isBroken) then(this)
    else this.waiting.push(then)
  }

  async #load() {
    try {
      this.url = await globalThis.exact.appFileURL(this.src)
      const image = new Image()
      image.src = this.url
      const isWhole = await image.decode().then(
        () => true,
        () => false,
      )
      const pixels = await pixelsOf(image)
      // A browser draws as much of a damaged file as it can read, which can be a few lines at the top.
      this.isBroken = !isWhole && inkShare(pixels) < LEAST_SHARE
      this.width = image.naturalWidth || 300
      this.height = image.naturalHeight || 150
      this.ground = groundOf(pixels)
      this.glow = glowOf(pixels)
      this.image = image
    } catch {
      this.isBroken = true
    }
    this.isReady = !this.isBroken
    for (const then of this.waiting.splice(0)) then(this)
  }
}

const files = new Map()
/** What draws pictures now. Each gives the places of the files it may draw. */
const users = new Set()

/** The picture at `src`, or null for one that is still on its way to this device. */
export function pictureAt(src) {
  if (!src) return null
  const file = files.get(src) ?? new PictureFile(src)
  files.set(src, file)
  return file
}

export function drawsPictures(user) {
  users.add(user)
}

/** Lets go of each picture that only `user` drew. */
export function drawsNoMore(user) {
  users.delete(user)
  const used = new Set([...users].flatMap(one => one.sources()))
  for (const src of files.keys()) if (!used.has(src)) files.delete(src)
}

/** A view of its own for `file`. */
export function viewOf(file) {
  const view = document.createElement('img')
  view.alt = ''
  view.draggable = false
  view.decoding = 'sync'
  view.style.backgroundColor = file.ground
  view.src = file.url
  return view
}

export const linesOf = text => (text === undefined || text === '' ? [] : text.split('\n'))
