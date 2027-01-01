import { glowOf, groundOf, inkShare, LIGHT_GROUND, pixelsOf, smallCopyOf } from './picture-glow.js'

const LEAST_SHARE = 0.25

/** Null for an SVG with HTML in it, as Mermaid draws its charts. The browser shows it, and lets no page read it. */
function readPixels(image) {
  try {
    return pixelsOf(image)
  } catch {
    return null
  }
}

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

  again() {
    this.isBroken = false
    this.#load()
  }

  /** Calls `then` once the picture can be drawn, or once it is known that it cannot. */
  settled(then) {
    if (this.isReady || this.isBroken) then(this)
    else this.waiting.push(then)
  }

  /** Calls `then` once the browser has tried a broken picture again. */
  triedAgain(then) {
    this.waiting.push(then)
  }

  async #load() {
    try {
      this.url = await globalThis.exact.appFileURL(this.src)
      const image = new Image()
      image.src = this.url
      await image.decode().catch(() => null)
      const small = await smallCopyOf(image)
      const pixels = readPixels(small ?? image)
      // A browser draws as much of a damaged file as it can read, and Chrome's decode() calls that a success. Only the
      // copy of such a file fails. The copy of an SVG without a size fails too.
      const isDamaged = small === null && !this.name.endsWith('.svg')
      const isMissing = isDamaged && (pixels === null || inkShare(pixels) < LEAST_SHARE)
      this.isBroken = image.naturalWidth === 0 || isMissing
      this.width = image.naturalWidth || 300
      this.height = image.naturalHeight || 150
      this.ground = pixels ? groundOf(pixels) : LIGHT_GROUND
      this.glow = pixels && glowOf(pixels)
      this.image = image
    } catch {
      this.isBroken = true
    }
    this.isReady = !this.isBroken
    if (this.isBroken) broken.add(this.name)
    for (const then of this.waiting.splice(0)) then(this)
  }
}

const files = new Map()
/** The names of the files that could not be drawn, also once no page holds them. */
const broken = new Set()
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

/** A picture can have been broken for a moment, as on a lost connection. */
export function tryBrokenAgain() {
  for (const file of files.values()) if (file.isBroken) file.again()
}

/** Whether `file` can be drawn now and could not before. It says so once. */
export const isMended = file => file.isReady && broken.delete(file.name)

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
