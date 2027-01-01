import { isReduced } from './spring.js'

const PIN =
  '<svg width="30" height="38" viewBox="0 0 30 38" aria-hidden="true"><path d="M15 38C10.8 32.7 0 25.8 0 15a15 15 0 0 1 30 0c0 10.8-10.8 17.7-15 23Z" fill="#ffae42" stroke="rgb(0 0 0/.25)"/><circle cx="15" cy="15" r="4" fill="#331f00"/></svg>'
const CHECK =
  '<svg width="46" height="38" viewBox="0 0 46 38" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 20 13 13L42 4"/></svg>'

const share = n => Math.min(1, Math.max(0, n))

/** A place on a picture, as shares of its width and height. */
export function spotOf(text) {
  const [x, y, side] = text.split(',')
  if (!x || !y) return null
  return { x: share(Number(x)), y: share(Number(y)), isOnBefore: side === 'before' }
}
export const spotAt = (x, y, isOnBefore) => ({ x: share(x), y: share(y), isOnBefore })
export const spotText = ({ x, y, isOnBefore }) => `${x.toFixed(4)},${y.toFixed(4)}${isOnBefore ? ',before' : ''}`

/** The pin of a comment about a place on a picture. Its tip is on the place, and it keeps its size as the picture zooms. */
export class Pin {
  constructor() {
    this.view = document.createElement('div')
    this.view.className = 'pin gone'
    this.view.dataset.testid = 'picture-pin'
    this.view.innerHTML = PIN
    this.spot = null
    this.isHeld = false
  }

  get isShown() {
    return this.spot !== null
  }

  /** Follows the place the page's data gives, unless a finger holds the pin. */
  show(spot) {
    if (this.isHeld) return
    this.spot = spot
    this.view.classList.toggle('gone', spot === null)
  }

  hold(spot) {
    this.spot = spot
    this.isHeld = true
    this.view.classList.remove('gone')
    this.view.classList.add('held')
  }

  letGo() {
    this.isHeld = false
    this.view.classList.remove('held')
  }

  place(x, y) {
    this.view.style.transform = `translate(${x}px,${y}px)`
  }
}

/** The mark that lands on a picture the person said OK to. */
export function landOk(on, x, y) {
  const mark = document.createElement('div')
  mark.className = 'mark'
  mark.innerHTML = CHECK
  mark.style.left = `${x}px`
  mark.style.top = `${y}px`
  on.append(mark)
  const from = isReduced() ? 1 : 0.4
  const to = isReduced() ? 1 : 1.12
  mark
    .animate(
      [
        { opacity: 0, transform: `scale(${from})`, easing: 'cubic-bezier(.3,1.7,.5,1)' },
        { opacity: 1, offset: 0.13 },
        { opacity: 1, transform: 'scale(1)', offset: 0.58 },
        { opacity: 1, transform: 'scale(1)', offset: 0.68, easing: 'ease-in' },
        { opacity: 0, transform: `scale(${to})` },
      ],
      { duration: 620, fill: 'both' },
    )
    .finished.then(() => mark.remove())
}

const MARKS = { ok: ', OK', comment: ', commented', changed: ', changed since you answered' }

/** One thin segment for each point along the top, which turns as the pages do. */
export class Segments {
  constructor(view) {
    this.view = view
    this.bars = []
  }

  show(points) {
    if (points.length !== this.bars.length) {
      this.bars = points.map(() => document.createElement('div'))
      for (const bar of this.bars) bar.className = 'bar'
      this.view.replaceChildren(...this.bars)
      this.view.style.gap = points.length > 24 ? '2px' : '4px'
      this.view.setAttribute('aria-valuemax', String(points.length))
    }
    for (const [i, bar] of this.bars.entries()) bar.dataset.mark = points[i].mark
  }

  follow(progress) {
    for (const [i, bar] of this.bars.entries())
      bar.style.setProperty('--near', String(Math.max(0, 1 - Math.abs(i - progress)).toFixed(3)))
  }

  say(points, i) {
    if (!points[i]) return
    this.view.setAttribute('aria-valuenow', String(i + 1))
    this.view.setAttribute(
      'aria-valuetext',
      `${i + 1} of ${points.length}, ${points[i].name}${MARKS[points[i].mark] ?? ''}`,
    )
  }

  /** The point whose segment is at `x` on the screen. */
  at(x) {
    const { left, width } = this.view.getBoundingClientRect()
    return Math.min(this.bars.length - 1, Math.max(0, Math.floor(((x - left) / width) * this.bars.length)))
  }
}

/** The dark blurred copy of the picture behind everything on the page. It turns from one picture to the next with the pages. */
export class Veil {
  constructor(view) {
    this.view = view
    this.under = view.querySelector('.under')
    this.over = view.querySelector('.over')
    this.dim = view.querySelector('.dim')
    this.drawn = new Map()
  }

  #draw(canvas, glow) {
    if (this.drawn.get(canvas) === glow) return
    this.drawn.set(canvas, glow)
    const drawing = canvas.getContext('2d')
    drawing.clearRect(0, 0, canvas.width, canvas.height)
    if (glow) drawing.drawImage(glow, 0, 0)
  }

  show(here, next, turned) {
    this.#draw(this.under, here)
    this.#draw(this.over, next)
    // With no next picture, the one here fades to the page's own dark.
    this.under.style.opacity = String(next ? 1 : 1 - turned)
    this.over.style.opacity = String(turned)
  }

  setBare(isBare) {
    this.dim.style.opacity = isBare ? '0.6' : '0'
  }
}
