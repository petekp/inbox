// The parts of the page that `app.ts` cannot reach, since Exact hides `document` and `navigator` from it.

import { PictureDeck } from './picture-deck.js'
import { partChanged, partEnded } from './picture-parts.js'
import { PictureStack } from './picture-stack.js'

/** The title or fold button that opens and closes what a click landed on, also for a click on the body of an open row. */
const foldAt = (control, target) => {
  if (control) return control.hasAttribute('aria-expanded') ? control : null
  return target.closest('[tabindex="-1"]')?.querySelector('[aria-expanded]') ?? null
}

let runBeganOn = null

// The second or later click of a multiple click acts only on the row or fold the first one was on, since that one may
// have moved something else under the pointer. A key's click counts 0.
const ignoreMovedClick = event => {
  if (!event.target?.closest) return
  const control = event.target.closest('button, a')
  const fold = foldAt(control, event.target)
  // Quick presses on the page of a question's points are each meant for it.
  const isOnPointsPage = event.target.closest('[data-testid="points"]') !== null
  const isLaterClick = event.detail > 1 && !isOnPointsPage
  if (!isLaterClick) runBeganOn = fold
  const isSameFold = fold !== null && fold === runBeganOn
  const pressesNothing = !control && !fold
  if (!isLaterClick || isSameFold || pressesNothing) return
  event.preventDefault()
  event.stopImmediatePropagation()
}

export function app() {
  // The browser adds the same listener once, however often Exact calls this.
  document.addEventListener('click', ignoreMovedClick, true)
}

export function appEnded() {
  document.removeEventListener('click', ignoreMovedClick, true)
}

export const element = partChanged
export const elementEnded = partEnded

// The tags that Exact makes through this module, in the form its `native-glue.js` asks for.
export const abi = 1
export const roster = { 'picture-deck': { snapshot: false }, 'picture-stack': { snapshot: false } }

const views = { 'picture-deck': PictureDeck, 'picture-stack': PictureStack }

export const create = (tag, node, props, event) => new views[tag](node, JSON.parse(props), event)
export const setProps = (view, props) => view.setProps(JSON.parse(props))
export const destroy = view => view.destroy()

let isAgent = false
export function connect({ agent }) {
  isAgent = agent
}

/** The copy the last press started: `give` settles its text, and `isCopied` says whether the browser took it. */
let started = null

/** Safari allows a copy only while the page handles the tap, so the browser gets a promise of the text. */
function startCopy(sequence) {
  started?.give(null)
  started = null
  // Exact's agent drives a page with a clipboard of its own, never the person's.
  if (isAgent || typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) return
  let give
  const content = new Promise((resolve, reject) => {
    give = text =>
      text === null
        ? reject(new Error('This press copies nothing.'))
        : resolve(new Blob([text], { type: 'text/plain' }))
  })
  content.catch(() => undefined)
  const isCopied = navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]).then(
    () => true,
    () => false,
  )
  started = { sequence, give, isCopied }
}

/** Answers `client-copy.ts`. */
export async function later({ step, sequence, text }) {
  if (step === 'start') startCopy(sequence)
  const copy = started?.sequence === sequence ? started : null
  if (step === 'give') copy?.give(text)
  return { isCopied: step === 'finish' && copy !== null && (await copy.isCopied) }
}
