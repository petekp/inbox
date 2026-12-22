import { enterDelayMs } from '../../core/view/row-motion'
import { blockSwapTimes, endsAt, swapPartFade } from './block-swap'
import { NEXT_FRAME_MS } from './block-glide'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { Sizes } from './heights'
import type { Message } from './screen'

/** A message's text as drawn, with the key its height is measured under, new for each text, so a new text reads no height. */
type Form = { message: Message; key: string }

/**
 * A change of the message's text: the former text, `from`, fades out from `since` until `outUntil` while its box holds
 * `fromHeight`. The new text draws from `inAt`, null until then, at no opacity until it measures. Then the box springs
 * to its height, and the text fades in once the box is nearly there, as a block that changes whole does
 * (`stepBlockSwap`). `isBack` says the message went back to the former text while it faded out, so that text fades
 * back in at once. `isFromHidden` says the former text never showed, as when it changed again before it measured, so its
 * fade out starts from where it is rather than from shown.
 */
type Swap = {
  from: Form
  since: number
  outUntil: number
  inAt: number | null
  isBack: boolean
  isFromHidden: boolean
  fromHeight?: number
}

/** The message the look shows, `shown`, and the change to it that runs, or null. */
export type MessageState = { shown: Form; swap: Swap | null }

/** What one draw of the message draws: its text, the key it measures under, its box's height and its fade. */
export type MessageDrawn = {
  message: Message
  key: string
  height: number | undefined
  fade: { opacity: number; duration: number; startsAt?: number }
}

/**
 * How long the new text waits to fade in while its box springs from `from` to `height`. The text sits in the middle of
 * the pane, so its box moves it whichever way the box changes size. It waits until the box is nearly there either way,
 * where a block in a list, whose content moves only while its box grows, waits only for a box that grows.
 */
const enterDelayOf = (height: number, from: number): number =>
  enterDelayMs(height, { x: height - Math.abs(height - from), v: 0 })

const isSame = (a: Message, b: Message): boolean => a.title === b.title && a.hint === b.hint && a.isError === b.isError

const liveSwap = (state: MessageState, now: number): Swap | null =>
  state.swap && now < endsAt(state.swap) ? state.swap : null

/**
 * The message state in the draw at `now` that shows `m`, from the last draw's, or null when the last draw showed no
 * message, so the message draws at once. `newKey` gives each new text a key no earlier text measured under.
 */
export function stepMessage(
  last: MessageState | null,
  m: Message,
  now: number,
  sizes: Sizes,
  newKey: () => string,
): MessageState {
  if (last === null) return { shown: { message: m, key: newKey() }, swap: null }
  const s = liveSwap(last, now)
  if (s?.inAt === null) {
    if (isSame(m, s.from.message)) return { shown: s.from, swap: { ...s, inAt: now, isBack: true } }
    return { shown: { ...last.shown, message: m }, swap: { ...s, inAt: now >= s.outUntil ? now : null } }
  }
  if (isSame(m, last.shown.message)) return { shown: last.shown, swap: s }
  const shownHeight = sizes.get(last.shown.key)
  const fromHeight = shownHeight ?? s?.fromHeight
  const outUntil = now + NEXT_FRAME_MS + LEAVE_FADE_MS

  return {
    shown: { message: m, key: newKey() },
    swap: {
      from: last.shown,
      since: now,
      outUntil,
      inAt: null,
      isBack: false,
      isFromHidden: s !== null && !s.isBack && shownHeight === undefined,
      ...(fromHeight === undefined ? {} : { fromHeight }),
    },
  }
}

/**
 * What the draw at `now` draws for `state`. At rest, the box holds the text's measured height. While the former text
 * fades out, the box holds its height. While the new text fades in, the box holds the former height until the new text
 * measures, then springs to it. A box the pane's width resized, as `isAtOnce` says, takes its text's height at once,
 * and its text keeps its fade. `aimedAt` says when the box took the height it springs to in this draw, which the new
 * text's wait counts from.
 */
export function messageDrawn(
  state: MessageState,
  now: number,
  sizes: Sizes,
  isAtOnce: (key: string) => boolean,
  aimedAt: (height: number | undefined) => number,
): MessageDrawn {
  const s = liveSwap(state, now)
  const form = s?.inAt === null ? s.from : state.shown
  const measured = sizes.get(form.key)
  const held = s?.inAt === null ? (s.fromHeight ?? measured) : (measured ?? s?.fromHeight)
  const height = isAtOnce(form.key) ? undefined : held
  const drawn = { message: form.message, key: form.key, height }
  const boxAt = aimedAt(height)
  if (s === null) return { ...drawn, fade: { opacity: 1, duration: 0 } }
  if (s.inAt === null)
    return {
      ...drawn,
      fade: swapPartFade({ isOut: true, isFirst: s.since === now && !s.isFromHidden, isInput: false }, null),
    }
  const inAt = s.isBack ? now : measured === undefined ? null : boxAt + enterDelayOf(measured, s.fromHeight ?? measured)

  return { ...drawn, fade: swapPartFade({ isOut: false, isFirst: false, isInput: false }, inAt) }
}

/** When the look next draws for the change `state` runs at `now`, or null. */
export function messageNextAt(state: MessageState, now: number): number | null {
  const next = blockSwapTimes(liveSwap(state, now)).filter(at => at > now)

  return next.length === 0 ? null : Math.min(...next)
}
