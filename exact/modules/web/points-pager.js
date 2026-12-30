import { colorEdges } from './points-edge.js'
import { Spring, isReduced } from './spring.js'

let flights = null
let pager = null

export const setFlights = node => (flights = node)

const widthOf = node => node.clientWidth

function hold(node) {
  node.style.scrollSnapType = 'none'
  node.style.scrollBehavior = 'auto'
}
function free(node) {
  node.style.scrollSnapType = ''
}

function start(e) {
  const node = e.element
  const made = { node, at: Number(e.data.at), count: e.data.count }
  made.spring = new Spring([0], ([x]) => (node.scrollLeft = x), { stiffness: 300, damping: 34 })
  node.style.scrollBehavior = 'auto'
  node.scrollLeft = made.at * widthOf(node)
  made.watch = new ResizeObserver(() => {
    made.spring.stop()
    free(node)
    node.scrollLeft = made.at * widthOf(node)
  })
  made.watch.observe(node)
  made.zoomed = new MutationObserver(changes => {
    for (const { target } of changes) if (target.hasAttribute('data-exact-zoom-layer')) wordsFollow(target)
  })
  made.zoomed.observe(node, { subtree: true, attributes: true, attributeFilter: ['style'] })
  colorEdges(node)
  let last = []
  const letGo = () => {
    if (!made.spring.isMoving) return
    made.caught = true
    made.hasMoved = false
    last = []
    made.spring.stop()
  }
  // The browser reports a drag whenever the page scrolls under a finger, so a press would look like one.
  const byHand = () => document.querySelector('[data-testid="let-go"]')?.click()
  let landed = null
  node.addEventListener(
    'touchstart',
    event => {
      letGo()
      landed = event.touches[0]
    },
    { passive: true },
  )
  let wheeledAt = -1000
  node.addEventListener(
    'wheel',
    event => {
      const isSideways = Math.abs(event.deltaX) > Math.abs(event.deltaY)
      if (!isSideways) return
      const isNewSwipe = event.timeStamp - wheeledAt > 150
      wheeledAt = event.timeStamp
      if (!isNewSwipe) return
      made.spring.stop()
      free(node)
      byHand()
    },
    { passive: true },
  )
  node.addEventListener(
    'touchmove',
    event => {
      const { clientX, clientY } = event.touches[0]
      const hasDragged = landed && Math.hypot(clientX - landed.clientX, clientY - landed.clientY) > 3
      if (hasDragged) {
        landed = null
        byHand()
      }
      const isDragging = landed === null
      if (!isDragging) return
      letGo()
      made.hasMoved = true
      last = [...last.filter(([t]) => event.timeStamp - t < 90), [event.timeStamp, node.scrollLeft]]
    },
    { passive: true },
  )
  const lift = event => {
    if (!made.caught || event.touches.length > 0) return
    made.caught = false
    const w = widthOf(node)
    const x = node.scrollLeft
    last = last.filter(([t]) => event.timeStamp - t < 90)
    const isTap = !made.hasMoved
    const passed = last.length > 1 ? (last.at(-1)[0] - last[0][0]) / 1000 : 0
    const speed = passed > 0 ? (last.at(-1)[1] - last[0][1]) / passed : 0
    const from = Math.round(x / w)
    const isFlick = Math.abs(speed) > 300
    const to = isFlick ? (speed > 0 ? Math.ceil(x / w) : Math.floor(x / w)) : from
    if (!isTap) made.at = Math.max(0, Math.min(Math.round(node.scrollWidth / w) - 1, to))
    last = []
    made.spring.x = [x]
    made.spring.go([made.at * w], { v: [speed], ended: () => free(node) })
  }
  node.addEventListener('touchend', lift)
  node.addEventListener('touchcancel', lift)
  return made
}

/** A zoomed picture covers the words below it, so they leave until it has its size back. */
function wordsFollow(layer) {
  const picture = layer.closest('[data-testid^="zoom-"]')
  if (!picture) return
  const isZoomed = new DOMMatrix(getComputedStyle(layer).transform).a > 1.02
  const end = picture.getBoundingClientRect().right
  for (const name of ['sides', 'words']) {
    const words = document.querySelector(`[data-testid="${name}-${picture.dataset.testid.slice(5)}"]`)
    if (!words) continue
    const isCovered = isZoomed && words.getBoundingClientRect().left < end
    // On the way out they wait until the picture has its size back.
    words.style.transition = isCovered ? 'opacity 70ms ease-out' : 'opacity 150ms ease-out 250ms'
    words.style.opacity = isCovered ? '0' : ''
    words.style.pointerEvents = isCovered ? 'none' : ''
  }
}

const part = (n, name) => document.querySelector(`[data-testid="${name}-${n + 1}"]`)

/** With Reduce Motion the page on screen fades away over the next one, so the picture is never missing. */
function dissolve(from) {
  for (const old of flights.querySelectorAll('[data-over]')) old.remove()
  const box = pager.node.getBoundingClientRect()
  const end = document.querySelector('[data-testid="dock"]').getBoundingClientRect().top
  const paper = getComputedStyle(document.querySelector('[data-testid="card"]')).backgroundColor
  const over = document.createElement('div')
  over.dataset.over = ''
  over.style.cssText = `position:absolute;left:0;top:${box.top}px;width:100%;height:${end - box.top}px;overflow:hidden;background:${paper}`
  for (const name of ['sheet', 'words', 'sides']) {
    const shown = part(from, name)
    if (!shown) continue
    const { left, top, width, height } = shown.getBoundingClientRect()
    const copy = shown.cloneNode(true)
    copy.style.cssText += `;position:absolute;left:${left}px;top:${top - box.top}px;width:${width}px;height:${height}px;right:auto;bottom:auto`
    over.append(copy)
  }
  flights.append(over)
  over
    .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-in-out', fill: 'forwards' })
    .finished.then(() => over.remove())
}

export function pagerChanged(e) {
  if (e.isNew) {
    pager = start(e)
    return
  }
  const at = Number(e.data.at)
  const isMoved = pager && at !== pager.at
  const isByFinger = e.data.turning !== 'true'
  // The agent added or removed points, so the page of a point may have another place in the row of pages.
  const isRecounted = pager !== null && e.data.count !== pager.count
  if (!isMoved && !isRecounted) return
  if (pager.caught && isByFinger && !isRecounted) return
  pager.caught = false
  pager.count = e.data.count
  const { node, spring } = pager
  const from = pager.at
  pager.at = at
  if (isByFinger && !isRecounted) return
  const x = at * widthOf(node)
  if (isRecounted || isReduced()) {
    spring.stop()
    if (!isRecounted) dissolve(from)
    node.style.scrollBehavior = 'auto'
    node.scrollLeft = x
    return
  }
  hold(node)
  if (!spring.isMoving) spring.x = [node.scrollLeft]
  spring.go([x], { ended: () => free(node) })
}

export function pagerEnded(e) {
  if (pager?.node !== e.element) return
  pager.spring.stop()
  pager.watch.disconnect()
  pager.zoomed.disconnect()
  pager = null
}
