import { eased, easeOut } from './easing'
import { FRAME_MS, HEIGHT_SETTLE_MS, springFrames, springStep } from './springs'
import type { SpringState } from './springs'
import { TURN_BACK_FADE } from './turn-back-cut'

/** How long a fade lasts when it does not move space, such as a hover or a row's fill, in ms. */
export const FADE_MS = 200

/**
 * How long the content of a block that leaves fades out, in ms. Its space holds its height meanwhile and closes as soon
 * as the content has faded, so no text is cut by a closing space. A row's panel fades out as fast as its row closes.
 */
export const LEAVE_FADE_MS = 120

/** How long the content of a block that enters, or a row's panel as it opens, fades in once its wait ends, in ms. */
export const ENTER_FADE_MS = 150

/**
 * How far a row's content sits above its place when it is fully faded out, in px. A row that leaves slides up to this
 * offset as it fades, and one that enters slides down from it, so the offset is always its share of the fade.
 */
export const SLIDE_PX = 8

/** Each delay `enterDelayMs` worked out. A look asks for the same ones in every draw of a move. */
const enterDelays = new Map<string, number>()
const ENTER_DELAYS_KEPT = 2000

/**
 * How long the content of a space that opens to `height` px, from none at rest or from `from`, waits before it fades
 * in, in ms: until the space stays within `slackPx` of open, half of `SLIDE_PX` by default, so the edge of a space
 * still opening never cuts the letters of content that slides down into it. A space that slides with its content gains
 * nothing from the slide, so its slack is the space under its content. A space that was shutting keeps shutting for a
 * moment before it turns, so the wait follows its speed as well as its height. A tall space comes the last few px
 * slowly, so the wait is at most what lets the fade end as the height spring comes to rest.
 */
export function enterDelayMs(height: number, from: SpringState = { x: 0, v: 0 }, slackPx = SLIDE_PX / 2): number {
  const key = `${height} ${from.x} ${from.v} ${slackPx}`
  const known = enterDelays.get(key)
  if (known !== undefined) return known
  const at = springFrames(from, height).findLastIndex(x => height - x > slackPx) + 1
  const delay = Math.min(at * FRAME_MS, HEIGHT_SETTLE_MS - ENTER_FADE_MS)
  if (enterDelays.size >= ENTER_DELAYS_KEPT) enterDelays.clear()
  enterDelays.set(key, delay)

  return delay
}

/** How long a line that moves from one section to another takes to reach its new place, in ms: as long as a height spring. */
export const LINE_MOVE_MS = HEIGHT_SETTLE_MS

/** The distance the move's spring runs over, in px, so the spring's stop threshold of half a pixel is a tiny share of the way. */
const LINE_MOVE_UNIT = 1000

/**
 * How far along its way a line is, from 0 to 1, `ms` after it starts to move from the place of the line it replaces to
 * its own. A subject that leaves the goal's list for the list after it, as Remove on the goal does, and back, as Undo
 * does, is two rows with different keys: the old one leaves and the new one enters. The new one is drawn at this share
 * of the way from the old one's box to its own, so the two read as one line moving, as Herdr's one block does. The
 * spring does not overshoot.
 */
export const lineMoveShare = (ms: number): number =>
  ms >= LINE_MOVE_MS ? 1 : Math.min(1, Math.max(0, springStep({ x: 0, v: 0 }, LINE_MOVE_UNIT, ms).x / LINE_MOVE_UNIT))

/**
 * Text that the edge of a moving space cuts shows under this opacity. A panel turned back while its space regrows is the
 * one exception: in the last frames of its eased-in fade (`TURN_BACK_FADE`), at most `TURN_BACK_CUT_FRAMES`, the
 * edge can cut the panel's last lines at up to `TURN_BACK_CUT_OPACITY`.
 */
export const CUT_OPACITY = 0.2

/** The opacity content holds while its space is short of open, as a line a press brings: under `CUT_OPACITY`, but not empty. */
export const FAINT_OPACITY = CUT_OPACITY / 2

/** How long content a press brings takes to fade from none to `FAINT_OPACITY`: as long as an opening panel's fade takes to pass it. */
export const FAINT_FADE_MS = ENTER_FADE_MS * FAINT_OPACITY

/**
 * How long a leave fade from `shown` takes to fall to `FAINT_OPACITY`, in ms, or none when it shows no more than that.
 * A row that changes form starts the form it takes then, so the space under its title never shows empty while the
 * last faint frames of the form it leaves run out.
 */
export function leaveFaintMs(shown: number): number {
  if (shown <= FAINT_OPACITY) return 0
  const done = 1 - FAINT_OPACITY / shown
  let lo = 0
  let hi = 1
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (easeOut(mid) < done) lo = mid
    else hi = mid
  }

  return Math.ceil(hi * LEAVE_FADE_MS)
}

/** How long a form a row leaves from whole takes to show faint: until then, a change back counts as turning it back. */
export const LEAVE_FAINT_MS = leaveFaintMs(1)

/**
 * One step of a fade: to `to` opacity over `ms` ms, after the step before it, eased in if `isEasedIn`, else eased
 * out. A step with a `name` is the fade of that name.
 */
export type FadeStep = { to: number; ms: number; isEasedIn?: true; name?: typeof TURN_BACK_FADE }

/** How long a space that opens to `height` px from `from` takes to come to rest, in ms. */
const spaceRestMs = (height: number, from: SpringState): number => (springFrames(from, height).length - 1) * FRAME_MS

/**
 * How a row's panel fades back in when the row opens again while it closes, from the `opacity` it shows and starting at
 * once. It takes one fade, or two when it draws with a long title's lower lines. While its space, opening to `height` px from `from`, is short of open, the fade ends
 * as the space comes to rest, and lasts at least `ENTER_FADE_MS`. A panel that shows under `CUT_OPACITY` then eases in,
 * so it stays faint while the growing edge cuts its lowest lines for as much of that time as the curve allows. A panel in
 * a space already open fades to full over `ENTER_FADE_MS`. `titleOpensMs` is how long the box of a title whose lower
 * lines fade with the panel takes to be nearly open. When that one fade would pass `CUT_OPACITY` sooner, the panel
 * eases in to `FAINT_OPACITY`, or stays at what it shows if that is more, until both spaces are nearly open. It then
 * fades to full, so neither edge cuts a line.
 */
export function turnBackFades(height: number, from: SpringState, opacity: number, titleOpensMs = 0): FadeStep[] {
  const opensMs = enterDelayMs(height, from)
  const isFaint = opacity < CUT_OPACITY
  const isEasedIn = isFaint && opensMs > 0
  const ms = opensMs === 0 ? ENTER_FADE_MS : Math.max(ENTER_FADE_MS, spaceRestMs(height, from))
  const shownAsTitleOpens = opacity + (1 - opacity) * eased(titleOpensMs / ms, isEasedIn)
  const wouldCutTitle = titleOpensMs > 0 && isFaint && shownAsTitleOpens >= CUT_OPACITY
  if (wouldCutTitle)
    return [
      { to: Math.max(opacity, FAINT_OPACITY), ms: Math.max(opensMs, titleOpensMs), isEasedIn: true },
      { to: 1, ms: ENTER_FADE_MS },
    ]

  return [isEasedIn ? { to: 1, ms, isEasedIn, name: TURN_BACK_FADE } : { to: 1, ms }]
}

/**
 * How content that shows faint while its space grows fades in, as a line a press brings: steps that start at once, from
 * the opacity it shows. While its space is already open, it fades in over `ENTER_FADE_MS`. While the space, opening to
 * `height` px from `from`, is short, it first fades to `FAINT_OPACITY`, as fast as an opening panel's fade passes it,
 * and holds there until the space stays within `slackPx` of open (`enterDelayMs`). With `slackPx` no more than the
 * space under its last line, the edge of the space cuts its lines only while they are that faint. It then fades to full
 * over `ENTER_FADE_MS`, as an opening panel does.
 */
export function faintWhileGrowingFades(height: number, from: SpringState, slackPx = SLIDE_PX / 2): FadeStep[] {
  const dimMs = enterDelayMs(height, from, slackPx)
  const full: FadeStep = { to: 1, ms: ENTER_FADE_MS }
  const faintMs = Math.min(dimMs, FAINT_FADE_MS)
  const holdMs = dimMs - faintMs
  const hold: FadeStep[] = holdMs > 0 ? [{ to: FAINT_OPACITY, ms: holdMs }] : []

  return dimMs > 0 ? [{ to: FAINT_OPACITY, ms: faintMs }, ...hold, full] : [full]
}

/**
 * How a panel fades out when its row closes while the panel still holds faint, its space short of open, from the
 * `opacity` it shows. The space shuts from where it is, at once, so the panel steps at once to
 * `FAINT_OPACITY` if it shows more, and fades from there to none over `LEAVE_FADE_MS`. Its text stays drawn while its
 * space shuts, and the shutting edge cuts it only while it is under `CUT_OPACITY`.
 */
export function faintCloseFades(opacity: number): FadeStep[] {
  const out: FadeStep = { to: 0, ms: LEAVE_FADE_MS }

  return opacity > FAINT_OPACITY ? [{ to: FAINT_OPACITY, ms: 0 }, out] : [out]
}

/**
 * How long an opening row's title keeps its closed form, in ms: until its space, opening to `height` px from `from`,
 * comes to rest. The title then takes its open form (`titleChange`) in a space that no longer moves, so no edge cuts a
 * line of it.
 */
export const titleSwapMs = spaceRestMs

/** When a title's two parts change as its row opens or closes, in ms from the move's start. */
type TitleChange = { upperAt: number; lower: { to: 0 | 1; delayMs: number; ms: number } }

/**
 * How a title changes between its closed form and its open form in the web, iPhone and Codex looks. The lines both forms
 * have, its upper lines, change form in one draw, at `upperAt`, with the "…" and the weight, so no draw shows two forms
 * of the same words. Only the lines below them, its lower lines, fade. An opening title's lower lines fade in from
 * `opensAt`, once its space is open, and its upper lines change in the draw that fade starts. A closing title's lower
 * lines fade out at once, as its row's panel does, and its upper lines change in the draw they have gone, which is when
 * the space starts to shut.
 */
export const titleChange = (isOpening: boolean, opensAt = 0): TitleChange =>
  isOpening
    ? { upperAt: opensAt, lower: { to: 1, delayMs: opensAt, ms: ENTER_FADE_MS } }
    : { upperAt: LEAVE_FADE_MS, lower: { to: 0, delayMs: 0, ms: LEAVE_FADE_MS } }

/** One form's fade while words change form in place: `delayMs` after the change starts, over `ms`. */
type WordsFade = { delayMs: number; ms: number }

/**
 * How words that two forms draw in the same place fade from one form to the other, as a settling row's one-line title
 * takes its settled color, and a Holds up line its other form. The form taken fades in over the whole fade, and the form
 * left fades out over the second half, so the words never dim. An opening row's fade over `ENTER_FADE_MS`, as its panel
 * fades in, and a closing one's over `LEAVE_FADE_MS`, as its panel fades out.
 */
export function sameWordsFades(isOpening: boolean): { taken: WordsFade; left: WordsFade } {
  const ms = isOpening ? ENTER_FADE_MS : LEAVE_FADE_MS

  return { taken: { delayMs: 0, ms }, left: { delayMs: ms / 2, ms: ms / 2 } }
}

/** The vertical offset of content at `opacity`: none when shown, `slidePx` above its place when faded out. */
export const slideOffset = (opacity: number, slidePx = SLIDE_PX): number =>
  -slidePx * (1 - Math.min(1, Math.max(0, opacity)))
