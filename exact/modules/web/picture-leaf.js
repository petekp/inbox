import { pictureAt, viewOf } from './picture-files.js'
import { landOk, Pin, spotAt } from './picture-marks.js'
import { isReduced, Spring } from './spring.js'

/** A scale on the same footing as the places, so that one spring moves both. */
const UNIT = 300
const mix = (a, b, t) => a + (b - a) * t
const clamp = (n, least, most) => Math.min(Math.max(least, most), Math.max(least, n))
const SOFT = 0.35

function fitted(file, { w, h }) {
  const scale = Math.min(w / file.width, h / file.height)
  return { w: file.width * scale, h: file.height * scale }
}

/** One page of the deck: a point's picture, which two fingers zoom, with its pin. */
export class PictureLeaf {
  constructor(index, point, deck) {
    this.index = index
    this.point = point
    this.deck = deck
    this.view = document.createElement('div')
    this.view.className = 'leaf'
    this.sheet = document.createElement('div')
    this.sheet.className = 'sheet'
    this.sheet.setAttribute('role', 'img')
    this.pin = new Pin()
    this.view.append(this.sheet, this.pin.view)
    /** The pictures this page has asked for. */
    this.asked = []
    this.showsBefore = false
    this.room = null
    /** The whole picture's place on the page while it has its own size. */
    this.rest = null
    this.arts = new Map()
    this.place = { x: 0, y: 0, scale: 1 }
    this.most = 4
    this.isPinched = false
    this.spring = new Spring([0, 0, UNIT], ([x, y, s]) => this.#draw({ x, y, scale: s / UNIT }), {
      stiffness: 260,
      damping: 32,
      rest: 0.2,
    })
  }

  // The picture

  get shownSrc() {
    const { picture, before } = this.point
    return (this.showsBefore && before !== '') || picture === '' ? before : picture
  }
  get file() {
    const file = pictureAt(this.shownSrc)
    return file?.isReady ? file : null
  }
  get hasPicture() {
    return this.file !== null
  }
  /** Whether nothing stands where the picture would, so that the words are all there is to see. */
  get isEmpty() {
    return [this.point.picture, this.point.before].every(src => pictureAt(src)?.isBroken ?? true)
  }
  get isBeforeShown() {
    return this.point.before !== '' && this.shownSrc === this.point.before
  }

  show(point, showsBefore) {
    const asked = [point.picture, point.before]
    const isOther = asked.some((src, i) => src !== this.asked[i])
    this.asked = asked
    this.point = point
    this.showsBefore = showsBefore
    this.sheet.setAttribute('aria-label', point.name)
    if (isOther) for (const src of asked) this.#load(src)
    this.#showSide()
    const { spot } = point
    this.pin.show(spot && spot.isOnBefore === this.isBeforeShown ? spot : null)
    this.#placePin()
  }

  remove() {
    this.spring.stop()
    this.view.remove()
  }

  #load(src) {
    pictureAt(src)?.settled(file => {
      const isWanted = src === this.point.picture || src === this.point.before
      if (!isWanted) return
      if (file.isBroken) return this.deck.cannotDraw(file)
      this.deck.canDraw(file)
      if (this.arts.has(src)) return
      for (const [old, { view }] of this.arts)
        if (old !== this.point.picture && old !== this.point.before) {
          view.remove()
          this.arts.delete(old)
        }
      const view = viewOf(file)
      // It gets its size once it has its place, which waits for the end of a pinch.
      view.style.width = '0'
      this.arts.set(src, { file, view })
      // The After picture stays under the Before one, so that nothing shows through as they turn.
      if (src === this.point.before) this.sheet.append(view)
      else this.sheet.prepend(view)
      this.#showSide()
      this.#fit()
      if (!isReduced()) view.animate({ opacity: [0, view.style.opacity] }, { duration: 200, easing: 'ease-out' })
      this.deck.pictureCame(this)
    })
  }

  #showSide() {
    const after = this.arts.get(this.point.picture)
    const before = this.arts.get(this.point.before)
    if (before) before.view.style.opacity = this.isBeforeShown ? '1' : '0'
    const isOtherShape =
      before && after && before.file.width * after.file.height !== after.file.width * before.file.height
    if (after) after.view.style.opacity = this.isBeforeShown && isOtherShape ? '0' : '1'
  }

  // Its place

  placeIn(room, page) {
    const isSame = this.room && ['x', 'y', 'w', 'h'].every(k => this.room[k] === room[k])
    if (isSame && this.page?.w === page.w && this.page?.h === page.h) return
    const isNewPage = this.page?.w !== page.w || this.page?.h !== page.h
    const seen = this.isZoomed ? this.#seen() : null
    const { rest, place } = this
    this.room = room
    this.page = page
    this.#fit(seen)
    const isMoved = rest !== null && rest !== this.rest && !isNewPage && seen === null
    if (isMoved && this.deck.phase === 'open')
      this.#glideFrom({ ...place, scale: (rest.w * place.scale) / this.rest.w })
  }

  /** The picture goes to its new place from where it was, as when the words under it get a line longer. */
  #glideFrom(place) {
    if (isReduced()) return
    this.#now(place)
    this.#glide({ scale: 1, x: this.rest.x, y: this.rest.y })
  }

  /** How wide the whole of a zoomed picture is, and which part of it is in the middle of the page. */
  #seen() {
    const { x, y, scale } = this.place
    const [w, h] = [this.rest.w * scale, this.rest.h * scale]
    return { wide: w, x: (this.page.w / 2 - x) / w, y: (this.page.h / 2 - y) / h }
  }

  #fit(seen = this.isZoomed ? this.#seen() : null) {
    const main = this.arts.get(this.point.picture)?.file ?? this.arts.get(this.point.before)?.file
    if (!main || !this.room || this.isPinched) return
    const { w, h } = fitted(main, this.room)
    this.rest = { x: this.room.x + (this.room.w - w) / 2, y: this.room.y + (this.room.h - h) / 2, w, h }
    this.sheet.style.width = `${w}px`
    this.sheet.style.height = `${h}px`
    for (const { file, view } of this.arts.values()) {
      const size = file === main ? { w, h } : fitted(file, { w, h })
      const style = { left: (w - size.w) / 2, top: (h - size.h) / 2, width: size.w, height: size.h }
      for (const [name, n] of Object.entries(style)) view.style[name] = `${n}px`
    }
    const pixels = main.width / (w * devicePixelRatio)
    // A tall picture has to get as wide as the page before its words can be read.
    this.most = Math.max(4, Math.min(12, pixels * 3), (this.page.w / w) * 1.25)
    const scale = seen ? clamp(seen.wide / w, 1, this.most) : 1
    const next =
      scale > 1.01
        ? { scale, x: this.page.w / 2 - seen.x * w * scale, y: this.page.h / 2 - seen.y * h * scale }
        : { scale: 1, x: this.rest.x, y: this.rest.y }
    this.#set(this.#kept(next))
  }

  /** The least and most of each place of the picture's corner. It goes from its room to the middle of the page as it grows. */
  #range(scale) {
    const { rest, page } = this
    const share = clamp((scale - 1) / 0.6, 0, 1)
    const along = (at, size, whole) => {
      const shrunk = scale < 1 ? (size - size * scale) / 2 : 0
      const middle = Math.max(0, (whole - size * scale) / 2)
      const first = mix(at + shrunk, middle, share)
      const last = whole - size * scale - mix(whole - at - size + shrunk, middle, share)
      return [Math.min(first, last), first]
    }
    return { x: along(rest.x, rest.w, page.w), y: along(rest.y, rest.h, page.h) }
  }

  #kept({ x, y, scale }) {
    const range = this.#range(scale)
    return { scale, x: clamp(x, ...range.x), y: clamp(y, ...range.y) }
  }

  #set(place) {
    this.spring.set([place.x, place.y, place.scale * UNIT])
    this.view.classList.remove('moves')
  }

  #draw(place) {
    this.place = place
    this.sheet.style.transform = `translate(${place.x}px,${place.y}px) scale(${place.scale})`
    this.#placePin()
  }

  #glide(place, { v, ...pull } = {}) {
    if (isReduced()) return this.#set(place)
    this.view.classList.add('moves')
    const ended = () => this.view.classList.remove('moves')
    this.spring.go([place.x, place.y, place.scale * UNIT], { v, stiffness: 260, damping: 32, ...pull, ended })
  }

  /** Whether the picture is zoomed, or on its way to be. */
  get isZoomed() {
    const scale = this.spring.isMoving ? this.spring.to[2] / UNIT : this.place.scale
    return scale > 1.01
  }

  /** The box of the picture that shows now, on the page. */
  get shownBox() {
    const art = this.arts.get(this.shownSrc)
    if (!art || !this.rest) return null
    const { x, y, scale } = this.place
    const [left, top, w, h] = ['left', 'top', 'width', 'height'].map(name => Number.parseFloat(art.view.style[name]))
    return { x: x + left * scale, y: y + top * scale, w: w * scale, h: h * scale }
  }

  holds(x, y) {
    const box = this.shownBox
    return box !== null && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h
  }

  // Two fingers, or a trackpad

  grab(x, y) {
    this.spring.stop()
    this.view.classList.add('moves')
    const { place } = this
    this.grip = {
      x: (x - place.x) / place.scale,
      y: (y - place.y) / place.scale,
      scale: place.scale,
      from: { x, y },
      place,
    }
  }

  /** The place under the fingers stays under them, softly past the picture's edges. */
  pinch(times, x, y) {
    const asked = this.grip.scale * times
    const scale =
      asked < 1 ? 1 - (1 - asked) * SOFT : asked > this.most ? this.most * (asked / this.most) ** SOFT : asked
    const free = { scale, x: x - this.grip.x * scale, y: y - this.grip.y * scale }
    const kept = this.#kept(free)
    this.#now({ scale, x: mix(kept.x, free.x, SOFT), y: mix(kept.y, free.y, SOFT) })
  }

  #now(place) {
    this.spring.x = [place.x, place.y, place.scale * UNIT]
    this.#draw(place)
  }

  /** Moves the zoomed picture with a finger. Gives how far past its edge the finger asks to go. */
  pan(x, y) {
    const { from, place } = this.grip
    const free = { scale: place.scale, x: place.x + x - from.x, y: place.y + y - from.y }
    const kept = this.#kept(free)
    const over = kept.x - free.x
    const canTurn = over !== 0 && this.deck.hasPage(this.index + Math.sign(over))
    this.#now({ ...kept, x: canTurn ? kept.x : mix(kept.x, free.x, SOFT), y: mix(kept.y, free.y, SOFT) })
    return canTurn ? over : 0
  }

  endPinch() {
    this.isPinched = false
    const isLate = [...this.arts.values()].some(({ view }) => view.style.height === '')
    if (isLate) this.#fit()
    this.letGo()
  }

  letGo(speed = { x: 0, y: 0 }) {
    const scale = clamp(this.place.scale, 1, this.most)
    if (scale <= 1.01) return this.zoomOut()
    const ratio = scale / this.place.scale
    const middle = { x: this.page.w / 2, y: this.page.h / 2 }
    const x = middle.x - (middle.x - this.place.x) * ratio + speed.x * 0.16
    const y = middle.y - (middle.y - this.place.y) * ratio + speed.y * 0.16
    const isThrown = Math.hypot(speed.x, speed.y) > 60
    const pull = isThrown ? { v: [speed.x, speed.y, 0], stiffness: 110, damping: 21 } : {}
    this.#glide(this.#kept({ scale, x, y }), pull)
  }

  /** Zooms with the place at `x`, `y` held still. */
  zoomTo(scale, x = this.page.w / 2, y = this.page.h / 2, isStill = false) {
    const next = clamp(scale, 1, this.most)
    const { place } = this
    const ratio = next / place.scale
    const to = this.#kept({ scale: next, x: x - (x - place.x) * ratio, y: y - (y - place.y) * ratio })
    if (isStill) this.#set(to)
    else this.#glide(to)
  }

  moveBy(x, y) {
    this.#set(this.#kept({ ...this.place, x: this.place.x + x, y: this.place.y + y }))
  }

  zoomOut(isStill = false) {
    if (!this.rest) return
    const to = { scale: 1, x: this.rest.x, y: this.rest.y }
    if (isStill) this.#set(to)
    else this.#glide(to, { stiffness: 300, damping: 33 })
  }

  // The pin and the mark of an OK

  spotAt(x, y) {
    const box = this.shownBox
    return box && spotAt((x - box.x) / box.w, (y - box.y) / box.h, this.isBeforeShown)
  }

  holdPin(spot) {
    this.pin.hold(spot)
    this.#placePin()
  }

  get pinPlace() {
    const box = this.shownBox
    const { spot } = this.pin
    return box && spot ? { x: box.x + spot.x * box.w, y: box.y + spot.y * box.h } : null
  }

  #placePin() {
    const at = this.pinPlace
    if (at) this.pin.place(at.x, at.y)
  }

  landOk(x, y) {
    landOk(this.view, x, y)
  }
}
