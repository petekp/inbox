import { Spring, isReduced } from './spring.js'

/** The page as a card on screen: left, top, width and height. */
const full = () => [0, 0, innerWidth, innerHeight]
const OPEN = { stiffness: 340, damping: 35 }
/** The top edge and the height get to their ends sooner than the rest, so no tall card covers the rows beside its own. */
const CLOSE = { stiffness: 300, damping: 32 }
const CLOSE_PULL = [1, 2.2, 1, 2.4]
const FADE_MS = 160

let stage = null
let leaving = null
/** The id of the row the page belongs to. */
let rowId = ''

const byTest = (root, name) => root.querySelector(`[data-testid="${name}"]`)
const smooth = (from, to, x) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)))
  return t * t * (3 - 2 * t)
}
const mix = (a, b, t) => a + (b - a) * t

/** A row on screen as it was when a press landed on it. The page can open on a press that changes the row's words. */
let pressed = null

export function rowPressed(event) {
  const row = event.target?.closest?.('[id^="content-"]')
  pressed = row ? { id: row.id, at: event.timeStamp, ...pictureOf(row) } : null
}

const PRESS_MS = 400

function boxOf(row) {
  const { left, top, width, height } = row.getBoundingClientRect()
  return [left, top, width, height]
}

const isDrawn = row => row !== null && row.getClientRects().length > 0

/** A copy of what `row` shows, which stands where the row stands. */
function pictureOf(row) {
  const ghost = row.cloneNode(true)
  for (const named of [ghost, ...ghost.querySelectorAll('[id], [data-testid]')]) {
    named.removeAttribute('id')
    named.removeAttribute('data-testid')
  }
  const { color, font, letterSpacing } = getComputedStyle(row)
  ghost.inert = true
  Object.assign(ghost.style, { color, font, letterSpacing })
  return { ghost, box: boxOf(row) }
}

function toneOf(row) {
  for (let node = row; node; node = node.parentElement) {
    const { backgroundColor } = getComputedStyle(node)
    const isClear = backgroundColor === 'transparent' || /[,/]\s*0\)$/.test(backgroundColor)
    if (!isClear) return backgroundColor
  }
  return 'transparent'
}

/** What the page grows out of. Its words fade in the place where they stand, at their own size. */
function sourceOf(card, isOpening) {
  const node = document.getElementById(rowId)
  if (!isDrawn(node)) return null
  const isJustPressed = isOpening && pressed?.id === rowId && performance.now() - pressed.at < PRESS_MS
  const { ghost, box } = isJustPressed ? pressed : pictureOf(node)
  const [left, top, width, height] = box
  ghost.style.cssText += `;visibility:visible;animation:none;position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;margin:0;box-sizing:border-box;overflow:hidden;pointer-events:none`
  card.append(ghost)
  return { node, ghost, radius: 0, box, tone: toneOf(node) }
}

/** Exact hides the list under a page that is open. It has to show around the page while the page is a card. */
const shown = document.createElement('style')
shown.textContent = '[data-page-moves] [data-testid^="screen-"]{visibility:visible!important}'
document.head.append(shown)

function place(node, corner, x, y, scale, opacity) {
  node.style.transformOrigin = corner
  node.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
  node.style.opacity = String(opacity)
}

function draw(made, [x, y, w, h]) {
  const { card, scrim, middle, top, foot, from } = made
  const W = innerWidth
  const H = innerHeight
  const isFull = x === 0 && y === 0 && w === W && h === H
  document.documentElement.toggleAttribute('data-page-moves', !isFull)
  if (isFull) {
    for (const [node, own] of made.styles) Object.assign(node.style, own)
    if (from) from.ghost.style.opacity = '0'
    for (const caption of made.captions) caption.style.opacity = ''
    made.captions = []
    scrim.style.opacity = '0.5'
    made.edge.style.opacity = '0'
    return
  }
  const least = from ? from.box[3] : 0
  const p = Math.max(0, Math.min(1, (h - least) / (H - least)))
  const scale = Math.max(0.01, w / W)
  const radius = mix(from?.radius ?? 40, 40, Math.min(1, p * 3)) * (1 - smooth(0.93, 1, p))
  card.style.clipPath = `inset(${y}px ${W - x - w}px ${H - y - h}px ${x}px round ${radius}px)`
  card.style.backgroundColor = from
    ? `color-mix(in srgb, ${made.paper} ${100 * smooth(0, 0.08, p)}%, ${from.tone})`
    : made.paper
  scrim.style.opacity = String(p * 0.5)
  made.edge.style.cssText = `${EDGE};left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-radius:${radius}px;opacity:${0.22 * smooth(0, 0.08, p) * (1 - smooth(0.93, 1, p))}`
  if (from) from.ghost.style.opacity = String(1 - smooth(0, 0.08, p))
  const room = Math.max(0, h - (H - made.room) * scale)
  const lift = made.isCentred ? Math.min(0, (room - made.room * scale) / 2) : 0
  place(middle, `0 ${-made.middleTop}px`, x, y + lift, scale, smooth(0.04, 0.16, p))
  place(top, `0 ${-made.topTop}px`, x, y, scale, smooth(0.35, 0.65, p))
  for (const caption of made.captions)
    caption.style.opacity = String(smooth(made.captionEnd, made.captionEnd + 50, h / scale))
  place(
    foot,
    '0 100%',
    x,
    y + Math.max(h, made.footEnd * scale) - H,
    scale,
    smooth(made.footFrom, made.footFrom + 0.1, h / scale / H),
  )
}

/** The views that draw the caption of the point on screen, and how far down the page they reach. */
function findCaptions(made, n) {
  const sheet = byTest(made.middle, `sheet-${n}`)
  const parts = sheet ? ['words', 'sides'].map(name => byTest(made.middle, `${name}-${n}`)) : []
  made.captions = parts.filter(part => part && getComputedStyle(part).opacity !== '0')
  const words = byTest(made.middle, `words-${n}`)
  const lines = byTest(made.middle, `lines-${n}`)
  const tall = words && lines ? Math.min(words.offsetHeight, lines.offsetHeight) : 0
  made.captionEnd = made.middleTop + (words ? words.offsetTop + tall : 0)
  // Below this height the lower part stops riding on the edge, so that it never passes over the caption.
  made.footEnd = sheet ? Math.min(innerHeight, made.captionEnd + made.foot.offsetHeight) : 0
}

const EDGE = 'position:fixed;box-sizing:border-box;pointer-events:none;border:0.5px solid currentColor'

function edgeOf(card) {
  const found = card.parentElement.querySelector(':scope > [data-edge]')
  if (found) return found
  const edge = document.createElement('div')
  edge.dataset.edge = ''
  edge.style.cssText = `${EDGE};opacity:0`
  card.after(edge)
  return edge
}

/** The styles that `draw` writes over, as Exact set them. */
const ownStyle = ({ style: { clipPath, backgroundColor, transformOrigin, transform, opacity } }) => ({
  clipPath,
  backgroundColor,
  transformOrigin,
  transform,
  opacity,
})

/** Notes where the parts of the page stand, which changes with the point on screen and the window's size. */
function measure(made) {
  const { middle, top, foot } = made
  made.middleTop = middle.offsetTop
  made.topTop = top.offsetTop
  made.room = middle.offsetHeight
  const n = Number(byTest(middle, 'pager').dataset.at) + 1
  const sheet = byTest(middle, `sheet-${n}`)
  made.isCentred = !sheet
  findCaptions(made, n)
  // How much of the page's height has to show before its lower part clears the words above it.
  made.footFrom = sheet ? Math.max(0.44, Math.min(0.9, (made.captionEnd + foot.offsetHeight) / innerHeight)) : 0.44
}

function cardOf(node, isOpening) {
  const [scrim, card, middle, top, foot] = ['scrim', 'card', 'middle', 'top', 'foot'].map(name => byTest(node, name))
  const made = { node, scrim, card, middle, top, foot, edge: edgeOf(card) }
  made.styles = new Map([card, middle, top, foot].map(n => [n, ownStyle(n)]))
  made.paper = getComputedStyle(card).backgroundColor
  measure(made)
  made.home = node.parentElement
  made.from = sourceOf(card, isOpening)
  made.spring = new Spring(full(), x => draw(made, x), { rest: 0.5 })
  return made
}

const show = (made, isShown) => made.from && (made.from.node.style.visibility = isShown ? '' : 'hidden')

/** The page covers the app, so a screen reader stays on it and the focus comes with it. */
function takeFocus(made, label) {
  const { node } = made
  made.focused = document.activeElement
  node.setAttribute('role', 'dialog')
  node.setAttribute('aria-modal', 'true')
  node.setAttribute('aria-label', label)
  node.tabIndex = -1
  node.style.outline = 'none'
  node.focus({ preventScroll: true })
}

/** The focus goes back to the button that opened the page, or to the row's title once that button has gone. */
function giveFocusBack({ focused }) {
  const hasMovedOn = document.activeElement !== null && document.activeElement !== document.body
  if (hasMovedOn) return
  const row = document.getElementById(rowId)
  const isThere = focused?.isConnected && focused !== document.body && !focused.disabled
  const next = isThere ? focused : row?.querySelector('button:not([disabled]), a, [tabindex]')
  next?.focus({ preventScroll: true })
}

/** Safari counts a row's slide twice when the page opens during it, if the slide adds to the row's place. */
function steadyRows() {
  const slides = document.getAnimations().filter(a => a.effect.getKeyframes().some(frame => 'translate' in frame))
  for (const { effect } of slides) {
    const isAlone = slides.filter(a => a.effect.target === effect.target).length === 1
    if (isAlone && effect.composite === 'add') effect.composite = 'replace'
  }
}

export function opened(node, data) {
  steadyRows()
  rowId = data.from || rowId
  const made = cardOf(node, true)
  // Safari draws a large picture some frames after the page around it, unless it is told to draw both at once.
  for (const image of node.querySelectorAll('img')) image.decoding = 'sync'
  takeFocus(made, data.label)
  stage = made
  const caught = leaving
  const x = caught?.spring.x
  const v = caught?.spring.v
  caught?.end()
  if (isReduced() || !made.from) {
    made.from?.ghost.remove()
    made.from = null
    node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' })
    return
  }
  show(made, false)
  made.spring.set(x ?? made.from.box)
  made.spring.go(full(), { v, ...OPEN })
}

export function settled(node, data) {
  rowId = data.from || rowId
  node.setAttribute('aria-label', data.label)
}

/** Exact takes the page off the screen at once, so the same node flies back into its row in a layer of its own. */
export function closed(node) {
  const made = stage
  if (made?.node !== node) return
  stage = null
  show(made, true)
  if (skipsNext) {
    queueMicrotask(() => giveFocusBack(made))
    skipsNext = false
    made.spring.stop()
    document.documentElement.removeAttribute('data-page-moves')
    return
  }
  const offsets = [...node.querySelectorAll('*')]
    .filter(n => n.scrollLeft || n.scrollTop)
    .map(n => [n, n.scrollLeft, n.scrollTop])
  const at = made.spring.x
  const speed = made.throw ?? made.spring.v
  made.spring.stop()
  queueMicrotask(() => {
    const layer = document.createElement('div')
    layer.inert = true
    layer.setAttribute('aria-hidden', 'true')
    layer.style.cssText = 'position:fixed;inset:0;z-index:39;pointer-events:none;overflow:hidden'
    made.home.append(layer)
    layer.append(node)
    for (const [n, left, top] of offsets) {
      n.style.scrollSnapType = 'none'
      n.style.scrollBehavior = 'auto'
      n.scrollLeft = left
      n.scrollTop = top
    }
    made.end = () => {
      made.spring.stop()
      layer.remove()
      show(made, true)
      if (leaving === made) leaving = null
      if (stage) return
      document.documentElement.removeAttribute('data-page-moves')
      // A row that the page still flies into is hidden, and cannot take the focus.
      giveFocusBack(made)
    }
    made.from?.ghost.remove()
    made.from = isReduced() ? null : sourceOf(made.card, false)
    const fade = () => {
      made.isFading = true
      layer
        .animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-in', fill: 'forwards' })
        .finished.then(made.end)
    }
    leaving = made
    if (!made.from) return fade()
    measure(made)
    show(made, false)
    // The list can move while the page is on its way, and the row can leave it.
    const follow = x => {
      const row = document.getElementById(rowId)
      if (isDrawn(row)) {
        made.spring.to = boxOf(row)
        made.from.box = made.spring.to
        if (row !== made.from.node) {
          show(made, true)
          made.from.node = row
          show(made, false)
        }
      } else if (!made.isFading) fade()
      draw(made, x)
    }
    made.spring = new Spring(at, follow, { rest: 0.5 })
    draw(made, at)
    made.spring.go(made.from.box, { v: speed, ...CLOSE, pull: CLOSE_PULL, ended: () => made.isFading || made.end() })
  })
}

let skipsNext = false
addEventListener(
  'popstate',
  event => {
    skipsNext = event.hasUAVisualTransition === true && stage !== null
    setTimeout(() => (skipsNext = false), 0)
  },
  { capture: true },
)

addEventListener('resize', () => {
  if (!stage) return
  measure(stage)
  if (stage.spring.isMoving) stage.spring.go(full())
  else stage.spring.x = full()
})

const CLOSE_AFTER = 170
const CLOSE_SPEED = 600

/** A finger that moves down first takes the page by hand. It closes when thrown or far enough, else it springs back. */
export function dragging(e) {
  const node = e.element
  let hold = null
  const isZoomed = target => {
    const zoom = target.closest?.('[data-testid^="zoom-"]')
    return zoom !== null && zoom !== undefined && zoom.scrollHeight > zoom.clientHeight + 1
  }
  const springBack = v => {
    if (isReduced()) stage.spring.set(full())
    else stage.spring.go(full(), { v, ...OPEN })
  }
  node.addEventListener(
    'touchstart',
    event => {
      if (hold?.from && stage?.node === node) springBack([0, 0, 0, 0])
      const isOneFinger = event.touches.length === 1
      const isInField = event.target.closest('textarea, [data-testid="strip"]') !== null
      const isInRead = (event.target.closest('[data-testid^="words-"]')?.scrollTop ?? 0) > 0
      if (!isOneFinger || isInField || isInRead || isZoomed(event.target)) {
        hold = null
        return
      }
      const { clientX, clientY } = event.touches[0]
      hold = { x: clientX, y: clientY, from: null, moves: [] }
    },
    { passive: true },
  )
  node.addEventListener(
    'touchmove',
    event => {
      if (!hold || stage?.node !== node) return
      const { clientX, clientY } = event.touches[0]
      const dx = clientX - hold.x
      const dy = clientY - hold.y
      if (!hold.from) {
        const isUndecided = Math.hypot(dx, dy) < 6
        if (isUndecided) return
        const isDown = dy > Math.abs(dx)
        if (!isDown || event.touches.length > 1) {
          hold = null
          return
        }
        stage.spring.stop()
        measure(stage)
        hold.from = { x: clientX, y: clientY, card: [...stage.spring.x] }
      }
      event.preventDefault()
      const mx = clientX - hold.from.x
      const my = clientY - hold.from.y
      const down = Math.max(0, my)
      const scale = 1 - 0.32 * (1 - Math.exp(-down / 420))
      const [left, top, width, height] = hold.from.card
      const x = hold.from.x + mx - (hold.from.x - left) * scale
      const y = hold.from.y + (my < 0 ? my * 0.25 : my) - (hold.from.y - top) * scale
      const next = [x, y, width * scale, height * scale]
      hold.moves.push([event.timeStamp, ...next])
      hold.moves = hold.moves.filter(([t]) => event.timeStamp - t < 90)
      stage.spring.x = next
      stage.spring.draw(next)
    },
    { passive: false },
  )
  const lift = event => {
    const held = hold
    hold = null
    if (!held?.from || stage?.node !== node) return
    const first = held.moves[0]
    const last = held.moves.at(-1)
    const isRested = event.timeStamp - last[0] > 90
    const passed = Math.max(8, last[0] - first[0]) / 1000
    const speed = isRested ? [0, 0, 0, 0] : last.slice(1).map((n, i) => (n - first[i + 1]) / passed)
    const moved = last[2] - held.from.card[1]
    const closes = event.type === 'touchend' && (speed[1] > CLOSE_SPEED || (moved > CLOSE_AFTER && speed[1] > -200))
    if (closes) {
      stage.throw = speed
      document.querySelector('[data-testid="points-back"]').click()
    } else springBack(speed)
  }
  node.addEventListener('touchend', lift)
  node.addEventListener('touchcancel', lift)
}
