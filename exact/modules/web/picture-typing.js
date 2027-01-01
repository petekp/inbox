import { parts } from './picture-parts.js'
import { isReduced } from './spring.js'

const RISE = 'transform 380ms cubic-bezier(.2,.9,.25,1)'
/** Safari takes the focus from the field as Done goes down, and Done then ends the comment itself. */
const AFTER_PRESS_MS = 350
/** The room a pin takes over its point. */
const PIN_PX = 44

const fieldIn = dock => dock?.querySelector('textarea') ?? null

/** Ends a comment when its field loses the focus to anything but the buttons beside it. */
export function watchField(deck, signal) {
  let isDockDown = false
  let isLost = false
  const leave = () => {
    const field = fieldIn(parts.dock)
    const isLeft = isLost && deck.facts.isTyping && field && document.activeElement !== field
    // A window that loses the focus gives it back to the field.
    if (isLeft && !isDockDown && document.hasFocus()) deck.say('leave-field')
  }
  const on = (name, then) => document.addEventListener(name, then, { capture: true, signal })
  on('pointerdown', event => (isDockDown = parts.dock?.contains(event.target) === true))
  for (const name of ['pointerup', 'pointercancel'])
    on(name, () =>
      setTimeout(() => {
        isDockDown = false
        leave()
      }, AFTER_PRESS_MS),
    )
  on('focusin', event => (isLost = isLost && event.target !== fieldIn(parts.dock)))
  on('focusout', event => {
    if (event.target !== fieldIn(parts.dock)) return
    isLost = true
    setTimeout(leave, 0)
  })
  globalThis.visualViewport?.addEventListener('resize', () => roomForField(deck), { signal })
}

/** Moves the picture clear of the field. One with a pin keeps its size. One too tall for the room shrinks. */
export function roomForField(deck) {
  const { facts, leaf, size, safe } = deck
  if (!leaf || !safe) return
  let next = ''
  let lift = 0
  const { dock } = parts
  const isOver = facts.isTyping && !facts.isWide && dock
  if (isOver) {
    const under = Number.parseFloat(getComputedStyle(dock).paddingBottom)
    const keyboard = Math.max(0, innerHeight - visualViewport.height - under)
    const top = safe.top + (facts.isSideways ? 17 : 66)
    const foot = size.h - keyboard - dock.offsetHeight - 16
    const { rest } = leaf
    if (!leaf.hasPicture) lift = wordsLift(deck, safe.top + 72, foot)
    else if (leaf.pin.isShown && leaf.pinPlace) {
      next = `translate(0px,${pinLift(leaf.pinPlace.y, leaf.shownBox, top, foot)}px)`
    } else if (rest && !leaf.isZoomed && rest.y + rest.h > foot) {
      const scale = Math.min(1, Math.max(0.2, (foot - top) / rest.h))
      const x = (size.w / 2 - rest.x - rest.w / 2) * scale
      const y = (top + foot) / 2 - size.h / 2 - (rest.y + rest.h / 2 - size.h / 2) * scale
      next = `translate(${x}px,${y}px) scale(${scale})`
    }
  }
  leaf.view.style.transition = isReduced() ? '' : RISE
  leaf.view.style.transform = next
  if (lift === (deck.wordsLift ?? 0)) return
  deck.wordsLift = lift
  deck.moveTo(deck.x)
}

/** How far a picture the field covers goes up, so that its pin stands in the middle of what is clear or as near as the picture's ends let it. */
function pinLift(pinY, box, top, foot) {
  const ends = [top - box.y, foot - box.y - box.h]
  if (ends[1] >= 0) return 0
  const toMiddle = (top + foot) / 2 - pinY
  const kept = Math.min(Math.max(...ends), Math.max(Math.min(...ends), toMiddle))
  return Math.min(0, Math.max(top + PIN_PX - pinY, kept))
}

/** How far large words go up to stand in the middle of what the field leaves. Words too long for it keep their place. */
function wordsLift(deck, top, foot) {
  const words = parts.words.get(deck.here)
  const lines = words?.firstElementChild
  if (!lines || lines.childElementCount === 0) return 0
  const first = lines.firstElementChild
  const last = lines.lastElementChild
  const from = words.offsetTop + lines.offsetTop + first.offsetTop - words.scrollTop
  const to = words.offsetTop + lines.offsetTop + last.offsetTop + last.offsetHeight - words.scrollTop
  return Math.min(0, Math.max(top - from, (top + foot) / 2 - (from + to) / 2))
}
