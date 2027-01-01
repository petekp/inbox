import { drawsNoMore, drawsPictures, isMended, linesOf, pictureAt, tryBrokenAgain } from './picture-files.js'
import { PictureFlight } from './picture-flight.js'
import { PictureHand } from './picture-hand.js'
import { PictureLeaf } from './picture-leaf.js'
import { LOOK } from './picture-look.js'
import { Segments, spotOf, Veil } from './picture-marks.js'
import { boxOf, parts } from './picture-parts.js'
import { roomForField, watchField } from './picture-typing.js'
import { isReduced, Spring } from './spring.js'

const GAP = 20
/** The dark space on each side of the picture in a wide window, where the arrows stand. */
const GUTTER = 64
const ARROW_SIZE = 44
const REACH = 2
/** Another page's answer to a turn by hand can come this much later. */
const ECHO_MS = 1500
const ARROW = d =>
  `<svg width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`

/** What the contract says of the page, one line of each list for each point. */
function factsOf(props) {
  const lists = Object.fromEntries(
    ['names', 'pictures', 'befores', 'marks', 'said', 'spots', 'comments', 'okays'].map(name => [
      name,
      linesOf(props[name]),
    ]),
  )
  const points = lists.names.map((name, i) => ({
    name,
    picture: lists.pictures[i] ?? '',
    before: lists.befores[i] ?? '',
    mark: lists.marks[i] ?? '',
    /** The mark in words, with the comma before them. */
    said: lists.said[i] ?? '',
    spot: spotOf(lists.spots[i] ?? ''),
    hasComment: lists.comments[i] === 'true',
    canOk: lists.okays[i] === 'true',
  }))
  return {
    points,
    at: Math.min(points.length - 1, Math.max(0, Number(props.at) || 0)),
    showsBefore: props.side === 'before',
    isTyping: props.typing === 'true',
    isSideways: props.sideways === 'true',
    isWide: props.wide !== '',
    /** The width of the words' column beside the picture in a wide window. */
    column: Number(props.wide),
    /** Empty while the page is open, "sent" when an answer closes it, and "back" when nothing was sent. */
    leaving: props.leaving ?? '',
    row: props.row ?? '',
  }
}

/** The `picture-deck` tag: one page for each point, side by side, under words and buttons that stand still. */
export class PictureDeck {
  constructor(element, props, event) {
    this.element = element
    this.say = text => event(8, text)
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    root.innerHTML = `<style>${LOOK}</style>
<div class="veil"><canvas class="under" width="64" height="64"></canvas><canvas class="over" width="64" height="64"></canvas><div class="foot"></div><div class="dim"></div></div>
<div class="pages"><div class="track"></div></div><div class="air"></div><div class="head"></div>
<div class="segments calm" role="slider" tabindex="0" aria-label="Point" aria-valuemin="1"></div>
<button class="arrow calm" data-step="-1" aria-label="Previous point">${ARROW('M10 2 2 10l8 8')}</button>
<button class="arrow calm" data-step="1" aria-label="Next point">${ARROW('m2 2 8 8-8 8')}</button>
<div class="safe"></div>`
    const find = name => root.querySelector(name)
    this.track = find('.track')
    this.air = find('.air')
    this.safeProbe = find('.safe')
    this.segments = new Segments(find('.segments'))
    this.veil = new Veil(find('.veil'))
    this.calm = [...root.querySelectorAll('.calm')]
    this.arrows = [...root.querySelectorAll('.arrow')]
    this.facts = factsOf({})
    /** 'opening', 'open', 'held', 'leaving' or 'gone'. */
    this.phase = 'opening'
    this.leaves = new Map()
    /** The page on screen, or the one it is turning to. */
    this.here = 0
    this.x = 0
    this.size = { w: 0, h: 0 }
    /** What the words leave of the page on screen for its picture. */
    this.room = { x: 0, y: 0, w: 1, h: 1 }
    this.turn = new Spring([0], ([x]) => this.moveTo(x), { stiffness: 210, damping: 28, rest: 0.3 })
    /** The page a hand turned to, until the contract hears of it. */
    this.untold = null
    this.sent = []
    /** The page to turn to after an answer, once its mark has shown and no finger holds the page. */
    this.owed = null
    this.due = 0
    this.saidBroken = new Set()
    this.flight = new PictureFlight(this)
    this.hand = new PictureHand(this)
    watchField(this, this.hand.listening.signal)
    this.resized = new ResizeObserver(() => this.layout())
    this.resized.observe(element)
    parts.changed = () => this.layout()
    drawsPictures(this)
    tryBrokenAgain()
    this.setProps(props)
  }

  sources() {
    return this.facts.points.flatMap(point => [point.picture, point.before])
  }

  get leaf() {
    return this.leaves.get(this.here)
  }
  get point() {
    return this.facts.points[this.here]
  }
  get pageWidth() {
    return this.size.w + GAP
  }
  get progress() {
    return this.size.w > 0 ? this.x / this.pageWidth : 0
  }
  /** The page whose picture fills most of the screen. */
  get nearest() {
    return this.clamped(Math.round(this.progress))
  }
  clamped(i) {
    return Math.min(Math.max(0, this.facts.points.length - 1), Math.max(0, i))
  }
  hasPage(i) {
    return i >= 0 && i < this.facts.points.length
  }

  // Facts

  setProps(props) {
    const was = this.facts
    const next = factsOf(props)
    const isFirst = was.points.length === 0
    this.facts = next
    this.element.toggleAttribute('data-wide', next.isSideways)
    this.element.toggleAttribute('data-beside', next.isWide)
    this.element.style.setProperty('--column', `${next.column}px`)
    this.element.toggleAttribute('data-typing', next.isTyping && !next.isWide)
    this.segments.show(next.points)
    if (next.points.length === 0) return
    if (isFirst) this.here = next.at
    const wasAt = isFirst ? was.at : this.#keepPlaces(was)
    const before = was.points.find(({ name }) => name === this.point.name)
    const isOkNow = before !== undefined && before.mark !== 'ok' && this.point.mark === 'ok'
    if (isOkNow) this.hand.okayed()
    const hasCommented = was.isTyping && !next.isTyping
    // A page that comes with an answer is the next one to see, and not word of an earlier swipe.
    if (isOkNow || hasCommented) this.sent = []
    this.#follow(next.at, wasAt, hasCommented ? 450 : isOkNow ? this.hand.markTime : 0)
    this.fill()
    this.layout()
    const { hand } = this
    if (was.isTyping !== next.isTyping || hand.saidBare !== hand.isBare) hand.showCalm()
    if (isFirst) this.flight.arrive()
    if (was.leaving === '' && next.leaving !== '') this.flight.leave(next.leaving === 'sent')
    if (was.leaving !== '' && next.leaving === '' && this.phase === 'leaving') this.flight.comeBack()
  }

  /**
   * Each page stays with its point, also under a finger, as the agent adds and removes points. Gives the place of the
   * page that the contract showed before.
   */
  #keepPlaces(was) {
    const { points, at } = this.facts
    const places = was.points.map(({ name }) => points.findIndex(point => point.name === name))
    const isSame = places.length === points.length && places.every((to, from) => to === from)
    if (isSame) return was.at
    const placeOf = i => (i !== null && places[i] >= 0 ? places[i] : null)
    const leaves = [...this.leaves]
    this.leaves.clear()
    for (const [i, leaf] of leaves) {
      const to = placeOf(i)
      if (to === null) leaf.remove()
      else {
        leaf.index = to
        this.leaves.set(to, leaf)
      }
    }
    this.sent = this.sent.map(placeOf).filter(i => i !== null)
    this.untold = placeOf(this.untold)
    this.hand.ticked = placeOf(this.hand.ticked)
    const { owed } = this
    if (placeOf(owed) === null) this.dropOwed()
    else this.owed = placeOf(owed)
    const to = placeOf(this.here)
    if (to === null) this.#leaveGone(at)
    else this.#shift(to - this.here)
    return placeOf(was.at) ?? at
  }

  /** The pages keep their place on the screen while their place in the row of pages changes. */
  #shift(by) {
    const px = by * this.pageWidth
    this.here += by
    this.x += px
    this.turn.x = [this.turn.x[0] + px]
    this.turn.to = [this.turn.to[0] + px]
    this.hand.shift(px)
  }

  /** The point on screen has gone, and nothing it was asked for happens. */
  #leaveGone(at) {
    this.turn.stop()
    this.here = at
    this.x = at * this.pageWidth
    this.untold = null
    this.sent = []
    this.hand.drop()
    this.dropOwed()
    if (this.phase === 'open') this.track.animate({ opacity: [0, 1] }, { duration: 180 })
  }

  /**
   * Goes to the page the shared rules chose, unless that is an answer to a page turned by hand earlier. It waits for the
   * mark of an OK to land, or for the keyboard to leave and the comment to show.
   */
  #follow(at, was, wait) {
    if (this.untold !== null) return
    if (at === this.here) this.dropOwed()
    const known = this.sent.lastIndexOf(at)
    if (at !== was && known >= 0) {
      this.sent.splice(0, known + 1)
      return
    }
    const isAsked = this.sent.length === 0 && at !== this.here && at !== this.owed && !this.hand.isTurning
    if (!isAsked) return
    this.dropOwed()
    if (wait === 0 && !this.hand.isDown) return this.turnTo(at)
    this.owed = at
    this.due = setTimeout(() => {
      this.due = 0
      this.turnOwed()
    }, wait)
  }

  dropOwed() {
    clearTimeout(this.due)
    this.due = 0
    this.owed = null
  }

  /** Makes the turn that an answer asked for, unless a finger holds the page. It then waits for the finger to leave. */
  turnOwed() {
    const isFree = this.due === 0 && !this.hand.isDown && this.phase === 'open' && !this.hand.isTurning
    if (this.owed === null || !isFree) return
    const at = this.owed
    this.owed = null
    this.turnTo(at)
  }

  /** The page on screen is `i`. That takes the place of a turn the shared rules asked for. */
  tellPage(i) {
    const isKnown = i === this.facts.at || this.sent.length > 0 || this.untold !== null || this.owed !== null
    if (i === this.here && isKnown) return
    this.dropOwed()
    this.here = i
    this.untold = i
    this.fill()
    this.hand.showCalm()
  }

  /** Runs before anything else is said of the page, and once the pictures rest, since the contract draws the page again. */
  tellUntold() {
    const i = this.untold
    if (i === null) return
    this.untold = null
    if (i === this.facts.at && this.sent.length === 0) return
    this.sent.push(i)
    this.say(`at:${i}`)
    setTimeout(() => (this.sent = []), ECHO_MS)
  }

  cannotDraw(file) {
    if (this.saidBroken.has(file.name)) return
    this.saidBroken.add(file.name)
    this.say(`broken:${file.name}`)
    this.hand.showCalm()
  }

  /** A picture that could not be drawn the last time the page was open can be drawn now. */
  canDraw(file) {
    if (isMended(file)) this.say(`mended:${file.name}`)
  }

  // Pages

  /** Makes the pages near the one on screen, so that their pictures are here before they are needed. */
  fill() {
    const { points, showsBefore } = this.facts
    const reach = this.phase === 'opening' ? 0 : REACH
    for (const [i, leaf] of this.leaves)
      if (Math.abs(i - this.here) > REACH || !points[i]) {
        leaf.remove()
        this.leaves.delete(i)
      }
    for (const [i, point] of points.entries()) {
      if (Math.abs(i - this.here) > reach) continue
      const leaf = this.leaves.get(i) ?? this.#make(i)
      leaf.show(point, showsBefore && i === this.here)
      leaf.view.inert = i !== this.here
    }
    this.segments.say(points, this.here)
    for (const arrow of this.arrows) arrow.hidden = !this.hasPage(this.here + Number(arrow.dataset.step))
    this.#seatArrows()
    this.shade()
  }

  #make(i) {
    const leaf = new PictureLeaf(i, this.facts.points[i], this)
    this.leaves.set(i, leaf)
    this.track.append(leaf.view)
    this.#seat(leaf)
    return leaf
  }

  pictureCame(leaf) {
    this.shade()
    this.#seatArrows()
    if (leaf.index === this.here && this.phase === 'opening') this.flight.aimAtPage()
  }

  // Layout

  #seat(leaf) {
    if (this.size.w === 0) return
    leaf.view.style.left = `${leaf.index * this.pageWidth}px`
    leaf.view.style.right = 'auto'
    leaf.view.style.width = `${this.size.w}px`
    if (!this.facts.isTyping || leaf.room === null) leaf.placeIn(this.#roomFor(leaf.index), this.size)
  }

  layout() {
    const { clientWidth: w, clientHeight: h } = this.element
    this.hand.attach(parts.stage)
    if (w === 0 || this.phase === 'gone') return
    const isOtherSize = w !== this.size.w || h !== this.size.h
    this.size = { w, h }
    const pad = getComputedStyle(this.safeProbe)
    const inset = side => Number.parseFloat(pad[`padding${side}`])
    this.safe = { top: inset('Top'), right: inset('Right'), bottom: inset('Bottom'), left: inset('Left') }
    const side = Math.max(16, this.safe.left, this.safe.right)
    Object.assign(this.segments.view.style, { left: `${side}px`, right: `${side}px`, top: `${this.safe.top + 6}px` })
    for (const leaf of this.leaves.values()) this.#seat(leaf)
    // Long words scroll under a finger. Over short ones the finger turns or closes the page.
    const isLong = new Map([...parts.words.values()].map(words => [words, words.scrollHeight > words.clientHeight + 1]))
    for (const [words, scrolls] of isLong) words.style.touchAction = scrolls ? 'pan-y' : 'none'
    this.#seatArrows()
    if (isOtherSize && !this.hand.isHolding) {
      this.turn.stop()
      this.x = this.here * this.pageWidth
    }
    this.moveTo(this.x)
    if (this.phase === 'opening') this.flight.aimAtPage()
    roomForField(this)
  }

  #seatArrows() {
    if (!this.safe) return
    const room = this.#roomFor(this.here)
    this.room = room
    const out = this.facts.isWide ? -GUTTER : 0
    const beside = (GUTTER - ARROW_SIZE) / 2
    const left = room.x + out + beside
    const right = room.x + room.w - out - beside - ARROW_SIZE
    const art = this.leaf?.rest
    for (const arrow of this.arrows) {
      const x = arrow.dataset.step === '1' ? right : left
      arrow.style.top = `${room.y + room.h / 2}px`
      arrow.style.left = `${x}px`
      const isOver = art != null && x + ARROW_SIZE > art.x && x < art.x + art.w
      arrow.toggleAttribute('data-over', isOver)
    }
  }

  /** What the words leave of the page, where the whole picture is as large as it can be. */
  #roomFor(i) {
    const { w, h } = this.size
    const { isSideways, isWide, column } = this.facts
    const { safe } = this
    const edge = isWide ? 24 : 0
    const gutter = isWide ? GUTTER : 0
    const top = safe.top + (isWide ? 30 : 17)
    const words = parts.words.get(i)
    const box = words && boxOf(words)
    const isHere = box && box.h > 1
    if (isSideways) {
      const left = safe.left + gutter
      const beside = isHere ? box.x - 20 : w * 0.56
      const right = isWide ? w - column - gutter : beside
      return {
        x: left,
        y: top,
        w: Math.max(80, right - left),
        h: Math.max(80, h - top - Math.max(12, safe.bottom, edge)),
      }
    }
    const foot = isHere ? box.y - 14 : h - safe.bottom - 190
    return { x: 0, y: top, w, h: Math.max(80, foot - top) }
  }

  // Turning

  moveTo(x) {
    this.x = x
    this.track.style.transform = `translate3d(${-x}px,0,0)`
    this.segments.follow(this.progress)
    for (const [i, words] of parts.words) {
      const off = i - this.progress
      const isAway = Math.abs(off) >= 1
      const isTypedOver = this.facts.isTyping && !this.facts.isWide && i === this.here && this.leaf?.hasPicture === true
      words.style.visibility = isAway ? 'hidden' : ''
      words.style.opacity = isTypedOver ? '0' : ''
      // The words come back after the buttons, which go down over their place with the keyboard.
      words.style.transition = isReduced() ? '' : isTypedOver ? 'opacity .1s' : 'opacity .16s .2s'
      const lift = i === this.here ? (this.wordsLift ?? 0) : 0
      if (this.phase !== 'held' && this.phase !== 'leaving')
        words.style.transform = off === 0 && lift === 0 ? '' : `translate(${off * this.pageWidth}px,${lift}px)`
      words.inert = i !== this.here || isTypedOver
    }
    this.shade()
  }

  shade() {
    const last = this.facts.points.length - 1
    if (last < 0) return
    const at = Math.min(last, Math.max(0, this.progress))
    const first = Math.floor(at)
    this.veil.show(this.#glow(first), this.#glow(first + 1), at - first)
  }

  #glow(i) {
    const point = this.facts.points[i]
    return point ? (pictureAt(point.picture || point.before)?.glow ?? null) : null
  }

  /** `speed` is in pixels a second. */
  turnTo(i, { speed, isByHand = false } = {}) {
    this.isTurnByHand = isByHand
    if (isByHand) this.tellPage(i)
    else {
      this.here = i
      this.fill()
      // The page draws behind its pictures, so each turn names the point it is for.
      this.say(`on:${i}`)
    }
    const to = i * this.pageWidth
    const isFar = Math.abs(i - this.progress) > 1.5
    if (isReduced() || isFar) {
      if (!isByHand || isFar) this.track.animate({ opacity: [0, 1] }, { duration: 180 })
      this.turn.stop()
      this.moveTo(to)
      return this.turned()
    }
    if (!this.turn.isMoving) {
      this.turn.x = [this.x]
      this.turn.v = [0]
    }
    this.turn.go([to], { v: speed === undefined ? undefined : [speed], ended: () => this.turned() })
  }

  turnBy(step) {
    const isOpen = this.phase === 'open' && this.hasPage(this.here + step)
    if (isOpen) this.turnTo(this.here + step, { isByHand: true })
  }

  /** The pictures rest. Whatever turned the page, the contract hears which point is on screen. */
  turned() {
    this.tellPage(this.nearest)
    for (const [i, leaf] of this.leaves) if (i !== this.here) leaf.zoomOut(true)
    this.tellUntold()
    this.hand.showCalm()
    this.layout()
    this.turnOwed()
  }

  destroy() {
    this.phase = 'gone'
    this.turn.stop()
    this.dropOwed()
    this.resized.disconnect()
    this.hand.end()
    this.flight.end()
    for (const leaf of this.leaves.values()) leaf.spring.stop()
    parts.changed = () => undefined
    drawsNoMore(this)
  }
}
