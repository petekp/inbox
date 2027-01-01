import { parts } from './picture-parts.js'

const TURN_PX = 36
const GAP_MS = 130
const ZOOM_ENDS_MS = 180
const LINE_PX = 16

/** A trackpad, a wheel and the keys that zoom. `hand` is the page's hand. */
export function watchWheel(hand) {
  const { deck } = hand
  const options = { signal: hand.listening.signal, passive: false }
  const canZoom = () => deck.phase === 'open' && !deck.facts.isTyping && deck.leaf?.rest
  let across = 0
  let last = 0
  let lastSize = 0
  /** A swipe turns one page, and the wheel events that follow it turn none. */
  let isSpent = false
  let zoomEnds = 0

  const at = ({ clientX, clientY }) => {
    const { left, top } = deck.element.getBoundingClientRect()
    return [clientX - left, clientY - top]
  }
  const zoom = (scale, event) => {
    if (!zoomEnds) hand.zoomBegan()
    clearTimeout(zoomEnds)
    deck.leaf.zoomTo(scale, ...at(event), true)
    hand.showCalm()
    zoomEnds = setTimeout(() => {
      zoomEnds = 0
      if (!deck.leaf?.isZoomed) deck.leaf?.zoomOut()
      hand.zoomEnded()
    }, ZOOM_ENDS_MS)
  }

  const turnBy = (dx, time) => {
    const isNewSwipe = time - last > GAP_MS || Math.abs(dx) > Math.max(24, lastSize * 2.5)
    last = time
    lastSize = Math.abs(dx)
    if (isNewSwipe) {
      across = 0
      isSpent = false
    }
    if (isSpent) return
    across += dx
    if (Math.abs(across) < TURN_PX) return
    isSpent = true
    hand.step(Math.sign(across))
  }

  deck.element.ownerDocument.addEventListener(
    'wheel',
    event => {
      if (!parts.stage?.contains(event.target) || deck.phase !== 'open') return
      const unit = event.deltaMode === 0 ? 1 : LINE_PX
      const [dx, dy] = [event.deltaX * unit, event.deltaY * unit]
      // A browser tells of a trackpad's pinch as a wheel with Control held.
      if (event.ctrlKey) {
        event.preventDefault()
        if (canZoom()) zoom(deck.leaf.place.scale * Math.exp(-dy * 0.012), event)
        return
      }
      const isAcross = Math.abs(dx) > Math.abs(dy)
      const words = [...parts.words.values()].find(part => part.contains(event.target))
      const isReading = words && words.scrollHeight > words.clientHeight + 1 && !isAcross
      if (isReading || event.target.closest('textarea')) return
      event.preventDefault()
      if (deck.leaf?.isZoomed) return deck.leaf.moveBy(-dx, -dy)
      if (isAcross) turnBy(dx, event.timeStamp)
    },
    options,
  )

  // Safari tells of a trackpad's pinch in events of its own.
  let from = 1
  const gesture = then => event => {
    if (!parts.stage?.contains(event.target)) return
    event.preventDefault()
    if (canZoom() && !hand.isDown) then(event)
  }
  document.addEventListener(
    'gesturestart',
    gesture(() => (from = deck.leaf.place.scale)),
    options,
  )
  document.addEventListener(
    'gesturechange',
    gesture(event => zoom(from * event.scale, event)),
    options,
  )
  document.addEventListener(
    'gestureend',
    gesture(() => undefined),
    options,
  )

  const steps = { '+': 1.5, '=': 1.5, '-': 1 / 1.5, 0: 0 }
  document.addEventListener(
    'keydown',
    event => {
      const isOurs = event.key in steps && !event.metaKey && !event.ctrlKey && !event.altKey && canZoom()
      if (!isOurs) return
      event.preventDefault()
      hand.zoomBegan()
      const scale = deck.leaf.place.scale * steps[event.key]
      if (scale > 1.05) deck.leaf.zoomTo(scale)
      else deck.leaf.zoomOut()
      hand.zoomEnded()
    },
    options,
  )
}
