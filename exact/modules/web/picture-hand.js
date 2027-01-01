import { parts } from './picture-parts.js'
import { spotText } from './picture-marks.js'
import { buttonAt, PicturePress } from './picture-press.js'
import { watchWheel } from './picture-wheel.js'
import { isReduced } from './spring.js'

const DOUBLE_MS = 280
const DOUBLE_PX = 48
const HOLD_MS = 320
const HOLD_PX = 8
/** A turn this near its end looks done, and a press then is for the page it ends on. */
const AT_REST_PX = 24
/** Safari takes a finger that comes in this near the left edge for its own swipe back. */
const EDGE_PX = 5
const TURN_SPEED = 300
const CLOSE_SPEED = 600
const CLOSE_PX = 110
/** How long the mark of an OK shows before the page turns: one that lands under a finger, and one from the button. */
const OWN_MARK_MS = 340
const BUTTON_MARK_MS = 200

const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

/** The fingers, the mouse and the trackpad on the page. */
export class PictureHand {
  constructor(deck) {
    this.deck = deck
    this.fingers = new Map()
    /** '', 'wait', 'turn', 'close', 'pan', 'pinch', 'pin' or 'scrub'. */
    this.mode = ''
    this.isCaught = false
    this.isBareByTap = false
    this.saidBare = false
    this.markTime = BUTTON_MARK_MS
    this.ticked = null
    this.firstTap = null
    this.deafUntil = 0
    this.listening = new AbortController()
    this.press = new PicturePress(this)
    for (const arrow of deck.arrows) arrow.addEventListener('click', () => this.step(Number(arrow.dataset.step)))
    watchWheel(this)
  }

  /** Listens on the part that holds the whole page, which Exact can make after the pictures. */
  attach(stage) {
    if (this.stage === stage || !stage) return
    const { deck } = this
    this.stage = stage
    stage.style.touchAction = 'none'
    const on = (name, then, options) =>
      stage.addEventListener(name, then, { signal: this.listening.signal, ...options })
    on('pointerdown', event => this.#came(event), { capture: true })
    on('pointermove', event => {
      this.#neared(event)
      this.#moved(event)
    })
    on('pointerleave', () => deck.element.removeAttribute('data-near'))
    on('pointerup', event => this.#left(event, false))
    on('pointercancel', event => this.#left(event, true))
    on('click', event => this.press.clicked(event), { capture: true })
    // A hold opens the browser's menu, which takes the pointer from the page.
    on('contextmenu', event => {
      if (!buttonAt(event) && !this.#wordsAt(event)) event.preventDefault()
    })
    // Words and buttons that a tap hid come back for the keyboard.
    on('focusin', event => {
      const isInCalm = parts.chrome?.contains(event.target) || this.deck.calm.includes(event.composedPath()[0])
      if (isInCalm && event.target.matches(':focus-visible')) this.unhide()
    })
  }

  get isDown() {
    return this.fingers.size > 0
  }
  get isHolding() {
    return this.isCaught || ['turn', 'pan', 'scrub'].includes(this.mode)
  }
  /** Whether a hand turns the page, or threw it. */
  get isTurning() {
    return this.isHolding || (this.deck.turn.isMoving && this.deck.isTurnByHand)
  }
  get isPageMoving() {
    const { turn, x } = this.deck
    return turn.isMoving && Math.abs(turn.to[0] - x) > AT_REST_PX
  }
  /** Whether the page is about to turn, or turns, because of an answer. */
  get isAnswerTurning() {
    const { deck } = this
    return deck.owed !== null || ((this.isPageMoving || this.isCaught) && !deck.isTurnByHand)
  }

  /** An arrow that has to stand on the picture shows only while the pointer is near its side. */
  #neared(event) {
    const { deck } = this
    const { x, w } = deck.room
    const along = (this.#at(event).x - x) / w
    const near = this.isDown || along > 1 ? 0 : along < 0.25 ? -1 : along > 0.75 ? 1 : 0
    if (Number(deck.element.dataset.near ?? 0) !== near) deck.element.dataset.near = near
  }

  // Fingers

  #at({ clientX, clientY }) {
    const { left, top } = this.deck.element.getBoundingClientRect()
    return { x: clientX - left, y: clientY - top }
  }

  #wordsAt(event) {
    return [...parts.words.values()].find(part => part.contains(event.composedPath()[0]))
  }

  #came(event) {
    const { deck } = this
    const isHeld = deck.phase === 'held' && this.isDown
    const isOpen = deck.phase === 'open' || deck.phase === 'opening' || isHeld
    const isMouse = event.pointerType === 'mouse'
    // A Mac opens a menu on a press with Control, and may not tell of its end.
    const isForMenu = event.button !== 0 || (isMouse && event.ctrlKey)
    if (!isOpen || isForMenu) return
    const target = event.composedPath()[0]
    const button = buttonAt(event)
    if (button) return this.press.began(button, event)
    const words = this.#wordsAt(event)
    // A mouse selects words. A finger on them moves the page.
    const isLeftAlone = (isMouse && words) || parts.dock?.contains(target)
    if (isLeftAlone) return
    const at = this.#at(event)
    this.fingers.set(event.pointerId, at)
    if (isMouse && deck.segments.view.contains(target)) return this.#scrub(event, 'scrub')
    if (this.fingers.size === 2) return this.#pinchBegan()
    if (this.fingers.size > 2) return
    this.mode = 'wait'
    const isAtEdge = event.pointerType === 'touch' && at.x < EDGE_PX
    this.start = {
      ...at,
      time: event.timeStamp,
      isOnWords: words !== undefined,
      wasTyping: deck.facts.isTyping,
      isAtEdge,
    }
    this.moves = []
    this.#track(event, at)
    this.isScrolled = (words?.scrollTop ?? 0) > 0
    if (this.isPageMoving) {
      deck.turn.stop()
      this.isCaught = true
    }
    const isOnPin = deck.leaf?.pin.view.contains(target) === true
    this.start.isOnPin = isOnPin
    const canPin = deck.phase === 'open' && !words && !deck.facts.isTyping && !this.isCaught && deck.owed === null
    if (canPin && (isOnPin || deck.leaf?.holds(at.x, at.y)))
      this.holdDue = setTimeout(() => this.#pinBegan(at), HOLD_MS)
  }

  #track({ timeStamp }, at) {
    this.moves.push({ time: timeStamp, ...at })
    this.moves = this.moves.filter(move => timeStamp - move.time < 90)
  }

  /** In pixels a second. A finger that rested before it left has no speed. */
  #speed(time) {
    const first = this.moves[0]
    const last = this.moves.at(-1)
    if (!first || time - last.time > 90) return { x: 0, y: 0 }
    const passed = Math.max(8, last.time - first.time) / 1000
    return { x: (last.x - first.x) / passed, y: (last.y - first.y) / passed }
  }

  #moved(event) {
    if (!this.fingers.has(event.pointerId)) return
    const isOver = event.pointerType === 'mouse' && event.buttons === 0
    if (isOver) return this.#left(event, true)
    const { deck, start } = this
    const at = this.#at(event)
    this.fingers.set(event.pointerId, at)
    if (this.mode === 'scrub') return this.#scrub(event)
    if (this.mode === 'pinch') return this.#pinched()
    this.#track(event, at)
    if (this.mode === 'wait') {
      const isStill = far(at, start) < HOLD_PX
      if (isStill) return
      this.#decide(at)
      this.#capture(event)
    }
    const dx = at.x - start.x
    if (this.mode === 'turn') deck.moveTo(this.#softly(this.turnFrom - dx))
    if (this.mode === 'close') deck.flight.carry(at.x, at.y)
    if (this.mode === 'pin') deck.leaf.holdPin(deck.leaf.spotAt(at.x, at.y))
    if (this.mode === 'pan') deck.moveTo(deck.here * deck.pageWidth + deck.leaf.pan(at.x, at.y))
  }

  /** The page goes on after a pointer that leaves the window. */
  #capture({ pointerId }) {
    if (this.mode !== '') this.stage.setPointerCapture(pointerId)
  }

  #softly(x) {
    const last = (this.deck.facts.points.length - 1) * this.deck.pageWidth
    if (x < 0) return x * 0.35
    return x > last ? last + (x - last) * 0.35 : x
  }

  #decide(at) {
    const { deck, start } = this
    clearTimeout(this.holdDue)
    const dx = at.x - start.x
    const dy = at.y - start.y
    const isZoomed = deck.leaf?.isZoomed === true
    const isAcross = Math.abs(dx) >= Math.abs(dy)
    if (start.isAtEdge && isAcross && !this.isCaught) {
      this.mode = ''
      return
    }
    if (start.isOnPin && deck.phase === 'open') return this.#pinBegan(at)
    if (deck.facts.isTyping) deck.say('leave-field')
    if (isZoomed && deck.phase === 'open') {
      this.mode = 'pan'
      deck.leaf.grab(start.x, start.y)
      return
    }
    const isDown = dy > Math.abs(dx)
    if (isDown && !this.isCaught && !start.wasTyping && !this.isScrolled) {
      this.mode = 'close'
      // The drag goes on from here, so that the picture does not jump by what decided it.
      deck.flight.take(at.x, at.y)
      return
    }
    if ((isAcross || this.isCaught) && deck.phase === 'open') {
      this.mode = 'turn'
      this.turnFrom = deck.x
      this.start = { ...start, ...at }
      deck.turn.stop()
      return
    }
    this.mode = ''
  }

  #left(event, isCancelled) {
    if (!this.fingers.delete(event.pointerId)) return
    clearTimeout(this.holdDue)
    const { deck, mode } = this
    if (mode === 'pinch') {
      if (this.fingers.size === 1) this.#pinchEnded()
      return
    }
    if (this.fingers.size > 0) return
    const at = this.#at(event)
    const speed = isCancelled ? { x: 0, y: 0 } : this.#speed(event.timeStamp)
    const wasCaught = this.isCaught
    this.mode = ''
    this.isCaught = false
    // A hold that can put no pin is not a tap either.
    const isHeld = event.timeStamp - this.start.time >= HOLD_MS && !this.start.wasTyping
    if (mode === 'wait' && !isCancelled && !wasCaught && !isHeld) this.#tapped(event.timeStamp, at)
    if (mode === 'turn') this.#settle(speed.x)
    if (mode === 'pan') this.#panEnded(speed)
    if (mode === 'pin') this.#pinEnded(isCancelled)
    if (mode === 'close') {
      const moved = at.y - this.start.y
      const isClosing = !isCancelled && (speed.y > CLOSE_SPEED || (moved > CLOSE_PX && speed.y > -200))
      deck.flight.letGo(speed, isClosing)
    }
    if (mode === 'wait' && wasCaught)
      deck.turnTo(deck.isTurnByHand ? deck.nearest : deck.here, { isByHand: deck.isTurnByHand })
    deck.turnOwed()
  }

  #settle(speed) {
    const { deck } = this
    const from = deck.clamped(Math.round(this.turnFrom / deck.pageWidth))
    const thrown = speed < 0 ? Math.ceil(deck.progress) : Math.floor(deck.progress)
    const next = Math.abs(speed) > TURN_SPEED ? thrown : Math.round(deck.progress)
    deck.turnTo(deck.clamped(Math.min(from + 1, Math.max(from - 1, next))), { speed: -speed, isByHand: true })
  }

  /** One page on or back, from a key, a wheel or a side button. */
  step(by) {
    if (this.deck.facts.isTyping) this.deck.say('leave-field')
    this.deck.turnBy(by)
  }

  // The thin segments at the top, for a mouse

  #scrub(event, began) {
    const { deck } = this
    this.mode = 'scrub'
    if (began) this.stage.setPointerCapture(event.pointerId)
    const i = deck.segments.at(event.clientX)
    if (i === deck.here) return
    if (deck.facts.isTyping) deck.say('leave-field')
    deck.turnTo(i, { isByHand: true })
  }

  // Zooming

  /** A look at the picture takes the place of the turn after an answer. */
  zoomBegan() {
    const { deck } = this
    this.firstTap = null
    if (deck.owed === null) return
    deck.dropOwed()
    deck.tellPage(deck.here)
  }

  zoomEnded() {
    const { deck } = this
    if (!deck.leaf?.isZoomed) this.isBareByTap = false
    deck.tellUntold()
    this.showCalm()
  }

  /** A second finger ends what the first one did. Neither does more, unless they zoom. */
  #pinchBegan() {
    const { deck, mode } = this
    clearTimeout(this.holdDue)
    const isTurned = mode === 'turn' || this.isCaught
    this.mode = ''
    this.isCaught = false
    if (mode === 'pin') this.#pinEnded(true)
    if (mode === 'close') deck.flight.letGo({ x: 0, y: 0 }, false)
    if (mode === 'pan') this.#panEnded({ x: 0, y: 0 })
    if (isTurned) deck.turnTo(deck.nearest, { isByHand: true })
    if (deck.phase !== 'open' || !deck.leaf?.rest || deck.facts.isTyping) return
    this.mode = 'pinch'
    this.zoomBegan()
    const { middle, apart } = this.#pair()
    this.apart = apart
    deck.leaf.isPinched = true
    deck.leaf.grab(middle.x, middle.y)
    this.showCalm()
  }

  #pair() {
    const [a, b] = [...this.fingers.values()]
    return { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, apart: Math.max(1, far(a, b)) }
  }

  #pinched() {
    if (this.fingers.size < 2) return
    const { middle, apart } = this.#pair()
    this.deck.leaf.pinch(apart / this.apart, middle.x, middle.y)
  }

  #pinchEnded() {
    this.deck.leaf.endPinch()
    this.mode = ''
    this.fingers.clear()
    this.zoomEnded()
    this.deck.turnOwed()
  }

  #panEnded(speed) {
    const { deck } = this
    const over = deck.x - deck.here * deck.pageWidth
    deck.leaf.letGo(over === 0 ? speed : undefined)
    if (over === 0) return
    const isTurned = Math.abs(over) > deck.pageWidth * 0.4 || (Math.abs(speed.x) > TURN_SPEED && speed.x * over < 0)
    deck.turnTo(deck.clamped(deck.here + (isTurned ? Math.sign(over) : 0)), { speed: -speed.x, isByHand: true })
  }

  // Hiding the words and buttons

  get isBare() {
    const { facts, leaf } = this.deck
    const isZooming = leaf ? leaf.isZoomed || leaf.isPinched : false
    // With no picture, the words are all there is to see.
    const isHidden = this.isBareByTap && leaf?.isEmpty !== true
    return !facts.isTyping && (isHidden || isZooming)
  }

  unhide() {
    if (!this.isBare) return
    this.isBareByTap = false
    if (this.deck.leaf?.isZoomed) this.deck.leaf.zoomOut()
    this.showCalm()
  }

  /** The fade starts at the first tap, and starts slowly, so that a second tap finds the page as it was. */
  showCalm(isTap = false) {
    const { deck } = this
    if (deck.phase !== 'open') return
    const { isBare } = this
    const ms = isReduced() ? 0 : isBare ? (isTap ? 260 : 120) : 180
    for (const view of [parts.chrome, ...deck.calm]) {
      if (!view) continue
      view.style.transition = `opacity ${ms}ms ${isBare && isTap ? 'ease-in' : 'ease-out'}`
      view.style.removeProperty('--calm')
      view.style.opacity = view.classList.contains('arrow') ? '' : isBare ? '0' : '1'
    }
    deck.element.toggleAttribute('data-bare', isBare)
    if (isBare && this.isBareByTap) deck.element.dataset.bare = 'tap'
    this.#letPass(isBare)
    deck.veil.setBare(isBare)
    if (this.saidBare === isBare) return
    this.saidBare = isBare
    deck.say(`bare:${isBare ? 1 : 0}`)
  }

  /** The words and buttons come back under the finger, so the second touch of a double tap goes past them. */
  #letPass(isBare) {
    const wait = performance.now() < this.deafUntil || this.firstTap ? DOUBLE_MS : 0
    clearTimeout(this.passDue)
    const set = isPassed => parts.chrome?.toggleAttribute('data-words-pass', isPassed)
    if (isBare || wait === 0) return set(isBare)
    set(true)
    this.passDue = setTimeout(() => set(false), wait)
  }

  /** The flight's own share of the words and buttons, on each of its frames. */
  drawCalm(calm) {
    const shown = this.isBare ? 0 : calm
    for (const view of [parts.chrome, ...this.deck.calm]) {
      if (!view) continue
      view.style.transition = 'none'
      view.style.setProperty(view.classList.contains('arrow') ? '--calm' : 'opacity', String(shown))
    }
  }

  // Taps

  #tapped(time, at) {
    const { deck, start, firstTap } = this
    if (time < this.deafUntil || deck.phase !== 'open') return
    if (this.isAnswerTurning) {
      this.firstTap = null
      return
    }
    deck.tellPage(deck.nearest)
    if (start.isOnPin && !this.isBare) {
      deck.tellUntold()
      return deck.say(`comment:${deck.here}`)
    }
    const isSecond = firstTap && start.time - firstTap.time < DOUBLE_MS && far(at, firstTap) < DOUBLE_PX
    if (isSecond) {
      this.firstTap = null
      return this.#okay(at)
    }
    if (start.wasTyping) {
      this.deafUntil = time + DOUBLE_MS
      if (deck.facts.isTyping) deck.say('leave-field')
      return
    }
    if (deck.leaf?.isZoomed) {
      this.firstTap = null
      this.deafUntil = time + DOUBLE_MS
      this.isBareByTap = false
      deck.leaf.zoomOut()
      return this.showCalm()
    }
    this.firstTap = { ...at, time }
    this.isBareByTap = !this.isBareByTap
    this.showCalm(true)
  }

  #okay(at) {
    const { deck } = this
    const { point, leaf } = deck
    this.isBareByTap = !this.isBareByTap
    this.showCalm()
    if (!point || !(point.canOk || point.mark === 'ok')) return
    if (point.hasComment) return this.#keepComment()
    leaf.landOk(at.x, at.y)
    if (point.mark === 'ok') return
    this.ticked = deck.here
    deck.tellUntold()
    deck.say(`ok:${deck.here}`)
  }

  /** A comment is never lost to a gesture. The words nod instead. */
  #keepComment() {
    if (isReduced()) return
    const nod = [0, -7, 5, -3, 0].map(x => `${x}px`)
    parts.words.get(this.deck.here)?.animate({ translate: nod }, { duration: 340, easing: 'ease-in-out' })
  }

  /** An OK has reached the page. One from the button or a key has no mark yet. */
  okayed() {
    const { deck } = this
    const isOwn = this.ticked === deck.here
    this.ticked = null
    this.markTime = isOwn ? OWN_MARK_MS : BUTTON_MARK_MS
    const box = deck.leaf?.shownBox
    if (isOwn || !box) return
    const [left, right] = [Math.max(0, box.x), Math.min(deck.size.w, box.x + box.w)]
    const [top, foot] = [Math.max(0, box.y), Math.min(deck.size.h, box.y + box.h)]
    deck.leaf.landOk((left + right) / 2, (top + foot) / 2)
  }

  // A comment about a place

  #pinBegan(at) {
    const { leaf } = this.deck
    clearTimeout(this.holdDue)
    if (!leaf?.hasPicture) return
    this.mode = 'pin'
    this.firstTap = null
    for (const id of this.fingers.keys()) this.stage.setPointerCapture(id)
    leaf.holdPin(leaf.spotAt(at.x, at.y))
  }

  #pinEnded(isCancelled) {
    const { deck, start } = this
    const { leaf, here } = deck
    const { spot } = leaf.pin
    leaf.pin.letGo()
    this.mode = ''
    const isMovedOnly = start.isOnPin && deck.point.hasComment
    if (isCancelled || !spot) return leaf.show(deck.point, deck.facts.showsBefore)
    this.isBareByTap = false
    deck.tellUntold()
    deck.say(`${isMovedOnly ? 'spot' : 'pin'}:${here}:${spotText(spot)}`)
  }

  /** The pages moved by `by` pixels under the hand, as points before them came or went. */
  shift(by) {
    this.turnFrom += by
  }

  /** The page under the hand has gone, and the press on it with it. */
  drop() {
    const { mode } = this
    clearTimeout(this.holdDue)
    this.fingers.clear()
    this.mode = ''
    this.isCaught = false
    this.firstTap = null
    this.isBareByTap = false
    if (mode === 'close') this.deck.flight.letGo({ x: 0, y: 0 }, false)
  }

  end() {
    clearTimeout(this.holdDue)
    clearTimeout(this.passDue)
    parts.chrome?.removeAttribute('data-words-pass')
    this.listening.abort()
  }
}
