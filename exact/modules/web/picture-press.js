import { parts } from './picture-parts.js'

const DOUBLE_MS = 280
const POINT_KEYS = ['o', 'c', 'b']

export const buttonAt = event => event.composedPath()[0].closest?.('button, a, textarea') ?? null

const isOfPoint = node => parts.dock?.contains(node) || [...parts.words.values()].some(words => words.contains(node))

/** The buttons and keys that act on the point on screen. */
export class PicturePress {
  constructor(hand) {
    this.hand = hand
    this.last = null
    this.refused = null
    const { signal } = hand.listening
    document.addEventListener('keydown', event => this.#keyed(event), { capture: true, signal })
  }

  /**
   * A press acts on the point on screen, which is not the contract's while a turn after an answer has not passed half
   * way. The second press of a quick two would answer twice. `what` is a button or a key.
   */
  #refuses(what, time) {
    const { hand, last } = this
    const { deck } = hand
    const isSecond = last?.what === what && what !== 'b' && time - last.time < DOUBLE_MS
    return isSecond || (hand.isAnswerTurning && deck.nearest !== (deck.owed ?? deck.here))
  }

  /** Whether the press goes on. The contract then knows the point it is for. */
  #takes(what, time) {
    if (this.#refuses(what, time)) return false
    this.last = { what, time }
    const { hand } = this
    const { deck } = hand
    // The picture that fills most of the screen is the one a press means, so a turn by hand ends there.
    const isBetween = !hand.isAnswerTurning && deck.nearest !== deck.here
    if (isBetween && deck.turn.isMoving) deck.turnTo(deck.nearest, { speed: deck.turn.v[0], isByHand: true })
    else if (isBetween) deck.tellPage(deck.nearest)
    deck.tellUntold()
    // The page can lag behind the pictures, so each press names the one it is for.
    deck.say(`on:${deck.here}`)
    return true
  }

  began(button, event) {
    if (!isOfPoint(button)) return
    this.refused = this.#takes(button, event.timeStamp) ? null : button
    if (this.refused) event.stopPropagation()
  }

  /** A click from a key or a screen reader has no pointer before it, and counts 0. */
  clicked(event) {
    const button = buttonAt(event)
    const isPointless = event.detail === 0 && button !== null && isOfPoint(button)
    const isRefused = isPointless ? !this.#takes(button, event.timeStamp) : button !== null && button === this.refused
    this.refused = null
    if (!isRefused) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }

  #keyed(event) {
    const button = event.composedPath()[0].closest?.('button')
    const isHeldEnter = event.key === 'Enter' && event.repeat && button && parts.stage?.contains(event.target)
    if (isHeldEnter) return event.preventDefault()
    const isPlain = !event.isComposing && !event.metaKey && !event.ctrlKey && !event.altKey && !event.repeat
    const isTyped = event.target.closest?.('textarea, input')
    const isForPoint = isPlain && !isTyped && POINT_KEYS.includes(event.key)
    if (!isForPoint || ['leaving', 'gone'].includes(this.hand.deck.phase)) return
    if (this.#takes(event.key, event.timeStamp)) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
}
