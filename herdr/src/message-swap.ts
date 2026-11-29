import { enterDelayMs } from '../../core/view/row-motion'
import { LEAVE_FADE_MS, ENTER_FADE_MS } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import { swapPartFade } from './block-swap'
import type { Sizes } from './heights'
import type { Message } from './screen'

/** A message's text as drawn, with the key its height is measured under, new for each text, so a new text reads no height. */
type Form = { message: Message; key: string }

/**
 * A change of the message's text: the former text, `from`, fades out from `since` until `outUntil` while its box holds.
 * The new text draws from `inAt`, null until then, at no opacity until it measures. Then the box springs from
 * `fromHeight` to its height, and the text fades in once the box is nearly there, as a block that changes whole does
 * (`stepBlockSwap`). `isBack` says the message went back to the former text while it faded out, so that text fades
 * back in at once.
 */
type Swap = { from: Form; since: number; outUntil: number; inAt: number | null; isBack: boolean; fromHeight?: number }

/** The message the look shows, `shown`, and the change to it that runs, or null. */
export type MessageState = { shown: Form; swap: Swap | null }

/** What one draw of the message draws: its text, the key it measures under, its box's height and its fade. */
export type MessageDrawn = {
  message: Message
  key: string
  height: number | undefined
  fade: { opacity: number; duration: number; delay: number }
}

const keyAt = (at: number): string => `message ${at}`

/**
 * How long the new text waits to fade in while its box springs from `from` to `height`. The text sits in the middle of
 * the pane, so its box moves it whichever way the box changes size. It waits until the box is nearly there either way,
 * where a block in a list, whose content moves only while its box grows, waits only for a box that grows.
 */
const enterDelayOf = (height: number, from: number): number =>
  enterDelayMs(height, { x: height - Math.abs(height - from), v: 0 })

const isSame = (a: Message, b: Message): boolean => a.title === b.title && a.hint === b.hint && a.isError === b.isError

const endsAt = (s: Swap): number => (s.inAt ?? Infinity) + NEXT_FRAME_MS + HEIGHT_SETTLE_MS + ENTER_FADE_MS

const liveSwap = (state: MessageState, now: number): Swap | null =>
  state.swap && now < endsAt(state.swap) ? state.swap : null

/**
 * The message state in the draw at `now` that shows `m`, from the last draw's, or null when the last draw showed no
 * message, so the message draws at once.
 */
export function stepMessage(last: MessageState | null, m: Message, now: number, sizes: Sizes): MessageState {
  if (last === null) return { shown: { message: m, key: keyAt(now) }, swap: null }
  const s = liveSwap(last, now)
  if (s?.inAt === null) {
    if (isSame(m, s.from.message)) return { shown: s.from, swap: { ...s, inAt: now, isBack: true } }
    const to = isSame(m, last.shown.message) ? last.shown : { message: m, key: keyAt(s.since) }
    return { shown: to, swap: { ...s, inAt: now >= s.outUntil ? now : null } }
  }
  if (isSame(m, last.shown.message)) return { shown: last.shown, swap: s }
  const fromHeight = sizes.get(last.shown.key)
  const outUntil = now + NEXT_FRAME_MS + LEAVE_FADE_MS

  return {
    shown: { message: m, key: keyAt(now) },
    swap: {
      from: last.shown,
      since: now,
      outUntil,
      inAt: null,
      isBack: false,
      ...(fromHeight === undefined ? {} : { fromHeight }),
    },
  }
}

/**
 * What the draw at `now` draws for `state`. At rest, the box holds the text's measured height, or takes the text's
 * height in a draw that takes heights at once. While the former text fades out, the box holds its height. While the
 * new text fades in, the box holds the former height until the new text measures, then springs to it.
 */
export function messageDrawn(
  state: MessageState,
  now: number,
  sizes: Sizes,
  isAtOnce: (key: string) => boolean,
): MessageDrawn {
  const s = liveSwap(state, now)
  const form = s?.inAt === null ? s.from : state.shown
  const measured = isAtOnce(form.key) ? undefined : sizes.get(form.key)
  const drawn = { message: form.message, key: form.key }
  if (s === null) return { ...drawn, height: measured, fade: { opacity: 1, duration: 0, delay: 0 } }
  if (s.inAt === null)
    return {
      ...drawn,
      height: measured,
      fade: swapPartFade({ isOut: true, isFirst: s.since === now, isInput: false }, null),
    }
  const delay = s.isBack ? 0 : measured === undefined ? null : enterDelayOf(measured, s.fromHeight ?? measured)

  return {
    ...drawn,
    height: measured ?? s.fromHeight,
    fade: swapPartFade({ isOut: false, isFirst: false, isInput: false }, delay),
  }
}

/** When the look next draws for the change `state` runs at `now`, or null. */
export function messageNextAt(state: MessageState, now: number): number | null {
  const s = liveSwap(state, now)
  if (s === null) return null
  const times = s.inAt === null ? [s.since + NEXT_FRAME_MS, s.outUntil] : [s.inAt + NEXT_FRAME_MS, endsAt(s)]
  const next = times.filter(at => at > now)

  return next.length === 0 ? null : Math.min(...next)
}
