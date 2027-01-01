import { pictureAt, viewOf } from './picture-files.js'
import { CARD, stackOf } from './picture-stack.js'
import { parts, showList, steadyRows } from './picture-parts.js'
import { isReduced, Spring } from './spring.js'

/** Shares are kept on the scale of the places, so that one spring moves both. */
const UNIT = 300
const FADE_MS = 200
const COVER_MS = 160
/** The words and buttons come when the list under them has nearly gone, and leave before it is back. */
const CALM_STARTS = 0.7
const VEIL_ENDS = 0.8
const BACK_MS = 1000

const share = n => Math.min(1, Math.max(0, n / UNIT))
const mix = (a, b, t) => a + (b - a) * t

/** When the browser has drawn a swipe back by itself, and the page has to be gone at once. */
let isBackDrawnAt = Number.NEGATIVE_INFINITY

/** The picture's way from the row's stack to the page and back. */
export class PictureFlight {
  constructor(deck) {
    this.deck = deck
    /** The picture in the air, and the one it turns into when the stack shows another. */
    this.card = null
    this.cover = null
    this.stack = null
    /** The middle, the size, and the shares of card, veil, words and sight. */
    this.spring = new Spring([0, 0, 0, 0, 0, 0, 0, 0], x => this.#fly(x), { rest: 0.4 })
    this.listening = new AbortController()
    addEventListener(
      'popstate',
      event => {
        if (!event.hasUAVisualTransition || deck.phase === 'gone') return
        isBackDrawnAt = performance.now()
        if (parts.stage) parts.stage.style.visibility = 'hidden'
      },
      { capture: true, signal: this.listening.signal },
    )
  }

  #setPhase(phase) {
    this.deck.phase = phase
    const isMoving = phase !== 'open' && phase !== 'gone'
    showList(isMoving)
    if (parts.stage) parts.stage.inert = phase === 'leaving' || phase === 'gone'
  }

  #values({ x, y, w, h }, isCard, veil, calm, seen = 1) {
    return [x + w / 2, y + h / 2, w, h, isCard * UNIT, veil * UNIT, calm * UNIT, seen * UNIT]
  }

  get #origin() {
    return this.deck.element.getBoundingClientRect()
  }

  /** The place of the stack's front card on the page, or null when the list does not show it. */
  #stackBox(stack) {
    const box = stack?.frontBox()
    if (!box) return null
    const { left, top } = this.#origin
    return { x: box.left - left, y: box.top - top, w: box.width, h: box.height }
  }

  // Opening

  arrive() {
    steadyRows()
    this.#setPhase('opening')
    const { deck } = this
    this.#takeFocus()
    const stack = stackOf(deck.facts.row)
    const from = this.#stackBox(stack)
    const { file } = deck.leaf
    const isStill = isReduced()
    if (from && file && !isStill) {
      this.#lift(file)
      this.stack = stack
      stack.takeFront(true)
      this.spring.set(this.#values(from, 1, 0, 0))
    } else {
      const page = { x: 0, y: 0, ...deck.size }
      this.spring.set(this.#values(page, 0, isStill ? 1 : 0, isStill ? 1 : 0))
      const { stage } = parts
      if (isStill) for (const view of [deck.element, stage]) view?.animate({ opacity: [0, 1] }, { duration: FADE_MS })
    }
    this.aimAtPage()
  }

  /** Where the whole picture goes on the page. The words may still be on their way, and move it once more. */
  aimAtPage() {
    const { leaf, size } = this.deck
    if (this.deck.phase !== 'opening' || size.w === 0) return
    const rest = leaf?.rest ?? { x: 0, y: 0, ...size }
    const calm = parts.chrome ? 1 : 0
    this.spring.go(this.#values(rest, 0, 1, calm), {
      stiffness: 270,
      damping: 31,
      pull: [1, 1, 1, 1, 1.6, 1.4, 1, 2],
      ended: () => this.#settle(),
    })
  }

  #settle() {
    if (!parts.chrome || !this.deck.leaf) return
    this.#takeFocus()
    this.#setPhase('open')
    this.#land()
    this.deck.fill()
    this.deck.layout()
    this.deck.hand.showCalm()
    this.deck.say(`on:${this.deck.here}`)
    this.deck.turnOwed()
  }

  // Closing

  /** Takes the picture off its page, as a card that can go anywhere on the screen. */
  #liftLeaf() {
    const { leaf } = this.deck
    const box = leaf?.shownBox
    if (this.card || !box) return
    this.#lift(leaf.file)
    leaf.pin.view.style.opacity = '0'
    this.spring.set(this.#values(box, 0, 1, this.deck.hand.isBare ? 0 : 1))
  }

  #lift(file) {
    this.card = this.#cardOf(file)
    this.rim = document.createElement('div')
    this.rim.className = 'rim'
    this.deck.air.append(this.card.view, this.rim)
    this.deck.leaf.view.style.opacity = '0'
  }

  /** A picture at the size of the page, which the flight only makes smaller. */
  #cardOf(file) {
    const { w, h } = this.deck.size
    const scale = Math.min(w / file.width, h / file.height)
    const card = { view: document.createElement('div'), src: file.src, w: file.width * scale, h: file.height * scale }
    card.view.className = 'flying'
    card.view.style.width = `${card.w}px`
    card.view.style.height = `${card.h}px`
    card.view.append(viewOf(file))
    return card
  }

  #land() {
    this.card?.view.remove()
    this.rim?.remove()
    this.cover?.view.remove()
    this.card = null
    this.cover = null
    this.stack?.takeFront(false)
    this.stack = null
    for (const leaf of this.deck.leaves.values()) {
      leaf.view.style.opacity = ''
      leaf.pin.view.style.opacity = ''
    }
    this.deck.track.style.opacity = ''
  }

  /** Closes the page into the stack. After a send the row has no stack, and the picture gets smaller and fades where it was. */
  leave(isSent) {
    const { deck } = this
    if (deck.phase === 'leaving' || deck.phase === 'gone') return
    const isBackDrawn = performance.now() - isBackDrawnAt < BACK_MS
    const isFromPage = deck.phase === 'open'
    deck.turn.stop()
    deck.dropOwed()
    if (isFromPage && !isBackDrawn && !isReduced()) {
      this.spring.set(this.#values({ x: 0, y: 0, ...deck.size }, 0, 1, deck.hand.isBare ? 0 : 1))
      this.#liftLeaf()
    }
    this.#setPhase('leaving')
    requestAnimationFrame(() => this.#giveFocusBack())
    if (isBackDrawn) return this.#finish()
    if (isReduced()) {
      const { stage } = parts
      const fade = stage.animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: 'forwards' })
      fade.finished.then(() => (deck.phase === 'leaving' ? this.#finish() : fade.cancel()))
      return
    }
    this.isSent = isSent
    this.#aimAtStack()
  }

  #aimAtStack() {
    const { deck } = this
    const stack = stackOf(deck.facts.row)
    if (stack !== this.stack) {
      this.stack?.takeFront(false)
      this.stack = this.card ? stack : null
      this.stack?.takeFront(true)
    }
    const place = this.#stackBox(stack)
    if (place) {
      this.last = place
      this.#coverWith(stack.front.src)
    }
    const gone = {
      x: (deck.size.w - CARD.width) / 2,
      y: deck.size.h * 0.4 - CARD.height / 2,
      w: CARD.width,
      h: CARD.height,
    }
    this.spring.go(this.#values(place ?? this.last ?? gone, 1, 0, 0, place ? 1 : 0), {
      stiffness: 300,
      damping: 33,
      pull: [1, 1, 1, 1, 1, 1, 1.3, place ? 1 : 1.8],
      ended: () => this.#finish(),
    })
  }

  /** The stack may show another picture than the one that lands on it, which then turns into it on the way. */
  #coverWith(src) {
    const isOther = this.card && src !== '' && src !== this.card.src && this.cover?.src !== src
    if (!isOther) return
    const file = pictureAt(src)
    if (!file?.isReady) return
    this.cover?.view.remove()
    this.cover = this.#cardOf(file)
    this.card.view.after(this.cover.view)
    this.cover.view.firstElementChild.animate({ opacity: [0, 1] }, { duration: COVER_MS, easing: 'ease-in-out' })
  }

  /** The page opens again on its way out, as when a send is cancelled. */
  comeBack() {
    this.cover?.view.remove()
    this.cover = null
    this.#setPhase('opening')
    this.#takeFocus()
    this.deck.layout()
  }

  // A hand that drags the page down

  get isMoving() {
    return this.spring.isMoving
  }

  take(x, y) {
    const { deck } = this
    if (deck.phase === 'open') {
      this.spring.set(this.#values({ x: 0, y: 0, ...deck.size }, 0, 1, 1))
      this.#liftLeaf()
    }
    this.spring.stop()
    this.#setPhase('held')
    const [mx, my, w, h, isCard, veil] = this.spring.x
    this.hold = { x, y, gripX: (x - mx) / w, gripY: (y - my) / h, w, h, isCard, veil }
    if (this.card && !this.stack) {
      this.stack = stackOf(deck.facts.row)
      this.stack?.takeFront(true)
    }
  }

  carry(x, y) {
    const { hold } = this
    const far = Math.hypot(x - hold.x, y - hold.y)
    const scale = 1 - 0.36 * (1 - Math.exp(-far / 380))
    const [w, h] = [hold.w * scale, hold.h * scale]
    const isCard = Math.max(hold.isCard, UNIT * Math.min(1, far / 180))
    const veil = hold.veil * (1 - 0.72 * Math.min(1, far / 320))
    const calm = UNIT * Math.max(0, 1 - far / 90)
    this.spring.x = [x - hold.gripX * w, y - hold.gripY * h, w, h, isCard, veil, calm, UNIT]
    this.#draw(this.spring.x)
  }

  letGo(speed, isClosing) {
    this.spring.v = [speed.x, speed.y, 0, 0, 0, 0, 0, 0]
    if (isClosing) {
      this.deck.say('back')
      this.leave(false)
    } else {
      this.#setPhase('opening')
      this.aimAtPage()
    }
  }

  // Frames

  #fly(x) {
    // The list can move while the page is on its way, and the row can leave it.
    if (this.deck.phase === 'leaving' && this.spring.isMoving) this.#aimAtStack()
    this.#draw(x)
  }

  #draw([mx, my, w, h, cardShare, veilShare, calmShare, seenShare]) {
    const { deck } = this
    const isCard = share(cardShare)
    const seen = share(seenShare)
    const box = { x: mx - w / 2, y: my - h / 2, w: Math.max(1, w), h: Math.max(1, h) }
    if (this.card) {
      this.#drawCard(this.card, box, isCard, seen)
      if (this.cover) this.#drawCard(this.cover, box, isCard, seen)
      const shadow = `0 6px 22px rgb(0 0 0/${(0.4 * isCard).toFixed(3)})`
      const { x, y } = box
      this.rim.style.cssText = `transform:translate(${x}px,${y}px);width:${box.w}px;height:${box.h}px;border-radius:${CARD.round * isCard}px;opacity:${isCard * seen};box-shadow:${shadow}`
    } else if (deck.phase === 'opening') deck.track.style.opacity = String(share(veilShare))
    else {
      deck.track.style.opacity = String(seen * share(veilShare))
      this.#moveWords(box)
    }
    deck.veil.view.style.opacity = String(Math.min(1, share(veilShare) / VEIL_ENDS))
    const calm = Math.max(0, (share(calmShare) - CALM_STARTS) / (1 - CALM_STARTS))
    deck.hand.drawCalm(calm)
  }

  /** The picture is cut from its top left, where its words start. */
  #drawCard(card, { x, y, w, h }, isCard, opacity) {
    const scale = Math.max(w / card.w, h / card.h)
    const right = Math.max(0, card.w - w / scale)
    const bottom = Math.max(0, card.h - h / scale)
    card.view.style.transform = `translate(${x}px,${y}px) scale(${scale})`
    card.view.style.clipPath = `inset(0 ${right}px ${bottom}px 0 round ${(CARD.round * isCard) / scale}px)`
    card.view.style.opacity = String(opacity)
  }

  /** A page with no picture has only its words to move. */
  #moveWords({ x, y, w }) {
    const words = parts.words.get(this.deck.here)
    if (!words) return
    const scale = this.deck.size.w > 0 ? w / this.deck.size.w : 1
    words.style.transformOrigin = `${-words.offsetLeft}px ${-words.offsetTop}px`
    words.style.transform = `translate(${x}px,${y}px) scale(${mix(scale, 1, 0.5)})`
  }

  #finish() {
    const { deck } = this
    this.spring.stop()
    this.#land()
    if (parts.stage) parts.stage.style.visibility = 'hidden'
    this.#setPhase('gone')
    deck.say('gone')
  }

  // The page covers the app, so a screen reader stays on it and the focus comes with it.

  #takeFocus() {
    const { stage } = parts
    if (!stage) return
    this.focused ??= document.activeElement
    stage.setAttribute('role', 'dialog')
    stage.setAttribute('aria-modal', 'true')
    stage.tabIndex = -1
    stage.style.outline = 'none'
    if (!stage.contains(document.activeElement)) stage.focus({ preventScroll: true })
  }

  /** The focus goes back to what opened the page, or to the row's title once that has gone. */
  #giveFocusBack() {
    const { activeElement } = document
    const hasMovedOn = activeElement && activeElement !== document.body && !parts.stage?.contains(activeElement)
    if (hasMovedOn) return
    const { row } = this.deck.facts
    const isThere = this.focused?.isConnected && this.focused !== document.body && !this.focused.disabled
    const title = document.querySelector(`[id^="content-"][id$="-${CSS.escape(row)}"]`)
    const next = isThere ? this.focused : title?.querySelector('button:not([disabled]), a, [tabindex]')
    next?.focus({ preventScroll: true })
  }

  end() {
    this.listening.abort()
    this.spring.stop()
    this.stack?.takeFront(false)
    showList(false)
  }
}
