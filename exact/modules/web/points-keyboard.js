import { isReduced } from './spring.js'

const RISE_MS = 380
const NO_KEYBOARD_MS = 600
const RISE = `translate ${RISE_MS}ms cubic-bezier(.2,.9,.25,1)`
let dock = null

/** Safari pans the whole page to a field that takes the focus, and the picture jumps. It leaves a field it cannot see alone. */
function stay(event) {
  const field = event.target
  if (!dock?.contains(field) || field.tagName !== 'TEXTAREA') return
  field.setSelectionRange(field.value.length, field.value.length)
  const hasScreenKeyboard = matchMedia('(pointer: coarse)').matches
  if (!hasScreenKeyboard) return
  const { backgroundColor } = getComputedStyle(dock)
  dock.style.borderImage = `linear-gradient(${backgroundColor} 0 0) fill 0 / 0 / 0 0 50vh 0`
  hideUntilRisen(field)
}

/** The bar around the field stays drawn. Only its text and cursor wait. */
function hideUntilRisen(field) {
  field.style.opacity = '0'
  const show = () => {
    visualViewport.removeEventListener('resize', rises)
    field.style.opacity = ''
  }
  let wait = setTimeout(show, NO_KEYBOARD_MS)
  const rises = () => {
    clearTimeout(wait)
    wait = setTimeout(show, isReduced() ? 0 : RISE_MS)
  }
  visualViewport.addEventListener('resize', rises)
}

document.addEventListener('focus', stay, true)
document.addEventListener('blur', () => dock && (dock.style.borderImage = ''), true)

/** `node` is the foot of the open page, or null once the page has gone. */
export function dockIsHere(node) {
  if (dock === node) return
  dock = node
  if (dock) dock.style.transition = isReduced() ? '' : RISE
}
