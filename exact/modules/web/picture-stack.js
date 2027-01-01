import { drawsNoMore, drawsPictures, linesOf, pictureAt, viewOf } from './picture-files.js'
import { isReduced } from './spring.js'

export const CARD = { width: 128, height: 156, round: 14 }
const TALL = 176
const WIDE = [0, CARD.width + 8, CARD.width + 88, 300]

const LOOK = `
:host{display:block;flex-shrink:0;height:${TALL}px;touch-action:manipulation;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;outline:none!important}
.card{--turn:0deg;--reach:0px;position:absolute;top:${(TALL - CARD.height) / 2}px;width:${CARD.width}px;height:${CARD.height}px;box-sizing:border-box;border-radius:${CARD.round}px;transition:transform .42s cubic-bezier(.3,1.5,.5,1)}
.card::after{content:"";position:absolute;inset:0;border-radius:inherit;border:1px solid light-dark(rgb(0 0 0/.13),rgb(255 255 255/.13));box-shadow:0 6px 22px light-dark(rgb(0 0 0/.24),rgb(0 0 0/.55))}
.clip{position:absolute;inset:0;overflow:hidden;border-radius:inherit;background:light-dark(#e9e9eb,#2c2c2e);display:grid;place-items:center;color:light-dark(#6c6c70,#98989f)}
.card:has(img) .clip{background:none}
.clip img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:0 0}
.second{--side:1}
.third{--side:-1}
.second,.third{transform:translateX(calc(var(--side)*84px)) rotate(calc(var(--side)*7deg)) scale(.9)}
@media (hover:hover){:host(:hover) :is(.second,.third){transform:translateX(calc(var(--side)*90px)) rotate(calc(var(--side)*8deg)) scale(.91)}}
:host([data-pressed]) :is(.second,.third){transform:translateX(calc(var(--side)*96px)) rotate(calc(var(--side)*9deg)) scale(.92)}
:host(:focus-visible) .front{outline:3px solid light-dark(#0a66d8,#7db7ff);outline-offset:3px}
@media (prefers-reduced-motion:reduce){.card{transition:none}}
`

const BROKEN =
  '<svg width="34" height="30" viewBox="0 0 34 30" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 4H6a4 4 0 0 0-4 4v14a4 4 0 0 0 4 4h20a4 4 0 0 0 4-4v-7"/><path d="m3 22 7-7 5 5 4-4 9 9"/><path d="M26 2v7M26 13v.1"/></svg>'

const stacks = new Set()
let pressed = null

/** The stack that the page of `row` closes into: the one that opened it, else one of the same row on screen. */
export function stackOf(row) {
  const shown = [...stacks].filter(stack => stack.row === row && stack.frontBox() !== null)
  return shown.includes(pressed) ? pressed : (shown[0] ?? null)
}

/** The `picture-stack` tag: up to three of a question's pictures as fanned cards, in the place of the button that opens them. */
export class PictureStack {
  constructor(element, props, event) {
    this.element = element
    this.row = ''
    /** The front card first. */
    this.cards = []
    this.root = element.shadowRoot ?? element.attachShadow({ mode: 'open' })
    this.root.innerHTML = `<style>${LOOK}</style>`
    this.listening = new AbortController()
    element.tabIndex = 0
    stacks.add(this)
    drawsPictures(this)
    this.#listen(() => {
      pressed = this
      event(8, 'open')
    })
    this.setProps(props)
  }

  sources() {
    return this.cards.map(card => card.src)
  }

  setProps({ pictures, cards, row }) {
    const sources = linesOf(pictures)
    const count = Math.min(3, Number(cards) || sources.length)
    this.row = row ?? ''
    if (count !== this.cards.length) this.#deal(count)
    for (const [i, card] of this.cards.entries()) this.#show(card, sources[i] ?? '')
  }

  #deal(count) {
    for (const card of this.cards) card.view.remove()
    const wide = WIDE[count]
    this.element.style.width = `${wide}px`
    const left = count === 2 ? 4 : (wide - CARD.width) / 2
    this.cards = ['front', 'second', 'third'].slice(0, count).map(place => {
      const view = document.createElement('div')
      view.className = `card ${place}`
      view.style.left = `${left}px`
      view.innerHTML = '<div class="clip"></div>'
      return { view, src: '' }
    })
    this.root.append(...this.cards.map(card => card.view).reverse())
  }

  #show(card, src) {
    if (card.src === src) return
    card.src = src
    const draw = file => {
      if (card.src !== src) return
      const clip = card.view.firstElementChild
      const isFirst = clip.childElementCount === 0
      if (file.isBroken) {
        clip.innerHTML = BROKEN
        file.triedAgain(draw)
        return
      }
      const art = viewOf(file)
      clip.replaceChildren(art)
      if (isFirst) art.animate({ opacity: [0, 1] }, { duration: isReduced() ? 0 : 180, easing: 'ease-out' })
    }
    pictureAt(src)?.settled(draw)
  }

  #listen(open) {
    const { element } = this
    const { signal } = this.listening
    const press = isPressed => element.toggleAttribute('data-pressed', isPressed)
    const on = (name, then) => element.addEventListener(name, then, { signal })
    on('pointerdown', event => event.button === 0 && press(true))
    for (const name of ['pointerup', 'pointercancel', 'pointerleave']) on(name, () => press(false))
    on('click', event => {
      event.stopPropagation()
      open()
    })
    on('keydown', event => {
      const isPress = (event.key === 'Enter' || event.key === ' ') && !event.repeat
      if (!isPress) return
      event.preventDefault()
      event.stopPropagation()
      open()
    })
  }

  get front() {
    return this.cards[0]
  }

  /** The front card's box on the screen, or null when the list does not show it. */
  frontBox() {
    const view = this.front?.view
    if (!view?.isConnected || !this.element.checkVisibility({ visibilityProperty: true })) return null
    const box = view.getBoundingClientRect()
    const middle = box.top + box.height / 2
    const isOnScreen = box.width > 0 && middle > 40 && middle < innerHeight - 40
    return isOnScreen ? box : null
  }

  /** The front card is not drawn while the page has its picture. */
  takeFront(isOut) {
    if (this.front) this.front.view.style.opacity = isOut ? '0' : ''
  }

  destroy() {
    this.listening.abort()
    stacks.delete(this)
    if (pressed === this) pressed = null
    drawsNoMore(this)
  }
}
