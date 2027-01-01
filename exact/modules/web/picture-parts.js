// The parts of the page that the contract draws: the page, its words and buttons, and the foot with OK and Comment.

import { dockIsHere } from './points-keyboard.js'

export const parts = { stage: null, chrome: null, dock: null, words: new Map(), changed: () => {} }

const resized = new ResizeObserver(() => parts.changed())

const HATCHES = ['stage', 'chrome', 'dock', 'words']

export function partChanged({ hatch, element, data, isNew }) {
  if (!HATCHES.includes(hatch)) return
  if (isNew) resized.observe(element)
  // Large words keep the size of their box as they get longer.
  if (isNew && hatch === 'words')
    queueMicrotask(() => element.firstElementChild && resized.observe(element.firstElementChild))
  if (hatch === 'words') {
    partEnded({ hatch, element })
    parts.words.set(Number(data.at), element)
  } else parts[hatch] = element
  if (hatch === 'stage') element.setAttribute('aria-label', data.label)
  if (hatch === 'dock') dockIsHere(element)
  parts.changed()
}

export function partEnded({ hatch, element }) {
  if (hatch === 'words') {
    for (const [i, words] of parts.words) if (words === element) parts.words.delete(i)
    return
  }
  if (parts[hatch] !== element) return
  parts[hatch] = null
  if (hatch === 'dock') dockIsHere(null)
}

/** The box of a part inside the page, before anything moved it. */
export const boxOf = ({ offsetLeft, offsetTop, offsetWidth, offsetHeight }) => ({
  x: offsetLeft,
  y: offsetTop,
  w: offsetWidth,
  h: offsetHeight,
})

/**
 * Exact hides the list under the open page. It has to show around the picture while the page opens and closes. Safari
 * says that the keyboard left only once it has gone, and the buttons go down with it.
 */
const shown = document.createElement('style')
shown.textContent = `[data-page-moves] [role="tabpanel"]:not([inert])>[data-testid^="screen-"]{visibility:visible!important}
[data-words-pass] *{pointer-events:none!important}
[data-testid="dock"][data-typing="false"]{translate:none!important}`
document.head.append(shown)

export const showList = isShown => document.documentElement.toggleAttribute('data-page-moves', isShown)

/** Safari counts a row's slide twice when the page opens during it, if the slide adds to the row's place. */
export function steadyRows() {
  const slides = document.getAnimations().filter(a => a.effect.getKeyframes().some(frame => 'translate' in frame))
  for (const { effect } of slides) {
    const isAlone = slides.filter(a => a.effect.target === effect.target).length === 1
    if (isAlone && effect.composite === 'add') effect.composite = 'replace'
  }
}
