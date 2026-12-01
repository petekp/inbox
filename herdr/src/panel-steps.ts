import {
  ENTER_FADE_MS,
  FAINT_OPACITY,
  LEAVE_FADE_MS,
  ROW_STATE_MS,
  enterDelayMs,
  turnBackFades,
  faintCloseFades,
  faintWhileGrowingFades,
} from '../../core/view/row-motion'
import type { FadeStep, RowState, RowTrack } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS, HEIGHT_SPRING, springStep } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import type { Glide } from './block-glide'
import { isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import { isStatusUnder } from './held-line'
import { isBackTo } from './form-back'
import type { FormSwap } from './form-swap'
import type { Tracked } from './tracks'
import type { UnderLine } from './under-line'

/**
 * One step of a panel's fade as its row turns back, closes while faint or takes a press, with when it starts and the
 * opacity it starts from. A step
 * of no length still lasts a frame, so the look draws it before the next step starts.
 */
export type PanelStep = FadeStep & { at: number; from: number }

/**
 * A row's panel space, the part of its box that holds the panel, as the look springs it: `box` is its spring at `at`,
 * the draw that last set its target, and `to` that target, so a move that turns back counts from where it really is.
 */
export type PanelSpace = { box: SpringState; at: number; to: number }

/** Where the panel space is at `now`, and how fast it moves. */
export const spaceNow = (s: PanelSpace, now: number): SpringState => springStep(s.box, s.to, now - s.at)

/**
 * Whether `space` aims taller than `rest`, the space it last rested at, by more than the height spring's rest distance,
 * so a measure that differs from the last only in its last digits is no growth.
 */
export const isGrowingFrom = (rest: PanelSpace | null, space: PanelSpace): boolean =>
  rest !== null && space.to > rest.to + HEIGHT_SPRING.epsilon

/** The panel space with its target set to `to` px in this draw, from where it is, or at rest there if it is new. */
export function aimSpace(last: PanelSpace | null, to: number, now: number): PanelSpace {
  if (last === null) return { box: { x: to, v: 0 }, at: now, to }

  return to === last.to ? last : { box: spaceNow(last, now), at: now, to }
}

function timed(now: number, from: number, fades: readonly FadeStep[]): PanelStep[] {
  let at = now
  let opacity = from

  return fades.map(step => {
    const started = { ...step, at, from: opacity }
    at += Math.max(step.ms, NEXT_FRAME_MS)
    opacity = step.to
    return started
  })
}

/** The fade step of a panel `height` px tall turned back in this draw at `opacity`, with its space at `space`. */
const turnBackSteps = (now: number, space: PanelSpace | null, height: number, opacity: number): PanelStep[] =>
  timed(now, opacity, turnBackFades(height, space ? spaceNow(space, now) : { x: height, v: 0 }, opacity))

/**
 * The fade steps of the panel of a row listed again while it leaves, from the opacity it shows under the row's own fade:
 * the opacity its steps hold, or whole. Until the row's box begins to shut, the panel turns back from where its space
 * is, so it fades on to whole when the space is open and waits faint while it still grows. Once the box has begun to
 * shut, the panel waits faint, as one that opens from shut does, until its space is nearly open.
 */
function stepsBackFromLeave(
  now: number,
  glide: Glide | null,
  space: PanelSpace | null,
  steps: PanelStep[] | null,
  height: number,
): PanelStep[] {
  const shutAt = glide?.shutAt ?? null
  const isShutting = shutAt !== null && now > shutAt
  const spaceAt = isShutting ? { x: 0, v: 0 } : space ? spaceNow(space, now) : { x: height, v: 0 }

  return timed(now, steps ? opacityAt(steps, now) : 1, faintWhileGrowingFades(height, spaceAt))
}

/**
 * The opacity the kept panel of a row that closes on `track` shows at `now`, with its box holding until `heldUntil`:
 * none if the box held nothing, as when the panel never showed, else fading out over `LEAVE_FADE_MS` until `heldUntil`.
 * It counts from whole, as the panel of an open row shows. A close that starts while the panel still fades in keeps the
 * steps of its fade out instead (`stepPanel`).
 */
function closingShownOf(track: RowTrack, heldUntil: number, now: number): number {
  if (heldUntil <= track.since) return 0

  return 1 - easeOut(Math.min(1, Math.max(0, (now - heldUntil + LEAVE_FADE_MS) / LEAVE_FADE_MS)))
}

/** The fade steps of a faint panel whose row closes in this draw, from the opacity its `steps` draw now. */
const faintCloseSteps = (now: number, steps: PanelStep[]): PanelStep[] => {
  const opacity = opacityAt(steps, now)

  return timed(now, opacity, faintCloseFades(opacity))
}

/** The progress of a cubic-bezier(`ax`, `ay`, `bx`, `by`) curve after the share `x` of its time. */
function bezier(ax: number, ay: number, bx: number, by: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const at = (t: number, a: number, b: number) => 3 * (1 - t) * (1 - t) * t * a + 3 * (1 - t) * t * t * b + t ** 3
  let lo = 0
  let hi = 1
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2
    if (at(mid, ax, bx) < x) lo = mid
    else hi = mid
  }

  return at((lo + hi) / 2, ay, by)
}

/** The progress of an `ease-out` fade, cubic-bezier(0, 0, .58, 1), after the share `x` of its time. */
export const easeOut = (x: number): number => bezier(0, 0, 0.58, 1, x)

/** The progress of a fade after the share `x` of its time: `ease-in`, cubic-bezier(.42, 0, 1, 1), if `isEasedIn`. */
export const eased = (x: number, isEasedIn = false): number => (isEasedIn ? bezier(0.42, 0, 1, 1, x) : easeOut(x))

/** The opacity a panel's fade `steps` draw at `now`. */
function opacityAt(steps: PanelStep[], now: number): number {
  const step = steps.findLast(s => s.at <= now) ?? steps[0]
  if (!step) return 0
  const share = step.ms > 0 ? Math.min(1, Math.max(0, (now - step.at) / step.ms)) : 1

  return step.from + (step.to - step.from) * eased(share, step.isEasedIn)
}

/**
 * The opacity a row's panel shows at `now` on its `track`: whole, unless the row opens, when the panel shows nothing
 * while it waits for its space, `height` px, to be nearly open, then fades in, or follows the `steps` of a panel turned
 * back.
 */
export function panelShownOf(track: RowTrack, steps: PanelStep[] | null, height: number, now: number): number {
  if (track.state !== 'opening') return 1
  if (steps) return opacityAt(steps, now)
  const fadesAt = track.since + NEXT_FRAME_MS + enterDelayMs(height)

  return easeOut(Math.min(1, Math.max(0, (now - fadesAt) / ENTER_FADE_MS)))
}

/**
 * The fade steps of the panel of a row that comes back open from its settled form, as Undo brings it, while that
 * change, `swap`, is live: the panel shows what the open form's lines show. It shows nothing from their first draw
 * until their wait for the row's space ends (`waitSwap`), then fades in with them, so it never trails them. A change
 * that turned back to the open form (`isBack`) shows its panel whole at once, and its steps say so, so a close after
 * it holds the panel's space. A form Undo brought back closed has no panel, so a row the selection then opens shows
 * its panel as any opening row does. A press that ended the lines' wait keeps its own steps. `isWithLines` says the
 * steps are those of the open form's lines, which the row's form fades as a whole.
 */
export function swapPanelSteps(
  track: RowTrack,
  swap: FormSwap | null,
  now: number,
): { steps: PanelStep[]; isWithLines: boolean } | null {
  const isOpen = track.state === 'opening' || track.state === 'open'
  if (!isOpen || swap === null || swap.isSettled) return null
  if (swap.isBack === true) return { steps: timed(now, 1, [{ to: 1, ms: 0 }]), isWithLines: false }
  if (swap.inAt === null || !swap.isOpenForm || swap.inWait?.isPressed === true) return null
  const hidden = { at: swap.inAt, from: 0, to: 0, ms: 0 }
  const wait = swap.inWait
  const steps = wait === null ? [hidden] : [hidden, { at: wait.from + wait.ms, from: 0, to: 1, ms: ENTER_FADE_MS }]

  return { steps, isWithLines: true }
}

/**
 * The open form whose panel a row keeps drawn, `opened`, while it closes and while it leaves before its close ends, as
 * does the copy a row that moves mid-close leaves in its old place. A row that leaves mid-close so keeps its panel left
 * out and its content where it is drawn as it fades.
 */
export function closingFormOf(state: RowState, block: Block, opened: RowBlock | null): RowBlock | null {
  const isLeavingMidClose = state === 'leaving' && opened !== null && opened !== block
  return block.kind === 'row' && (state === 'closing' || isLeavingMidClose) ? opened : null
}

/**
 * A row's panel fades in as it opens and out as it closes, from where it is when the move turns back. A row that opens
 * while the lines of the open form it left still fade out keeps that form's panel shown only when its block, `b`, turns
 * back to that form (`isBackTo`). A form with other lines waits for its space.
 */
export function panelOf(
  state: RowState,
  isStart: boolean,
  last: { track: RowTrack; opened: RowBlock | null; swap: FormSwap | null } | undefined,
  closing: RowBlock | null,
  b: Block,
): number | null {
  const isLeftPanelShown =
    last?.swap?.inAt === null && isOpenRow(last.swap.from) && (state !== 'opening' || isBackTo(last.swap, b))
  const wasPanelFolding =
    last?.track.state === 'opening' || (last?.track.state === 'closing' && last.opened !== null) || isLeftPanelShown
  const isFrom = isStart && !wasPanelFolding
  if (state === 'opening') return isFrom ? 0 : 1
  if (closing) return state === 'closing' && isFrom ? 1 : 0

  return null
}

/** Whether an opening row's panel still holds faint in its fade steps at `now`, short of its last step. */
export const isPanelFaint = (t: Pick<Tracked, 'track' | 'panelSteps'>, now: number): boolean =>
  t.track.state === 'opening' && t.panelSteps !== null && now < (t.panelSteps.at(-1)?.at ?? now)

/**
 * Whether an opening row's panel shows faint at `now` while its space, `height` px when open, is short of open: it
 * holds faint in its fade steps, or its fade back in has not yet passed `FAINT_OPACITY`. A row closed then shuts its
 * space at once, and the panel fades out as the space shuts (`faintCloseFades`), as the Codex tab's `isFaintShort` does.
 */
export function isPanelFaintShort(
  t: Pick<Tracked, 'track' | 'panelSteps' | 'panelSpace'>,
  height: number,
  now: number,
) {
  if (isPanelFaint(t, now)) return true
  const isShort = t.panelSpace !== null && enterDelayMs(height, spaceNow(t.panelSpace, now)) > 0

  return (
    t.track.state === 'opening' && t.panelSteps !== null && isShort && opacityAt(t.panelSteps, now) <= FAINT_OPACITY
  )
}

/**
 * A press that steps a row's panel to `FAINT_OPACITY` at once, so it shows in the press's own draw. `close` is the
 * press's answer closing the row with a status after its title, such as "Addressing…": the panel fades out from faint,
 * and the status shows faint over it until the panel has gone. `open` brings a status under the buttons of a row whose
 * panel still waits for its space: the panel and the status hold faint until its space is nearly open, then fade in by
 * the time the row is open. A status whose own fade in starts after the panel's, as one the reply field pushes down,
 * keeps its own faint start and fades in once its space is nearly open.
 */
type PanelPress = 'close' | 'open' | null

/** Whether a row's closed form, `b`, draws a status after its title that its open form, `opened`, did not. */
const addsTitleLine = (opened: RowBlock, b: Block): boolean =>
  b.kind === 'row' &&
  b.feedback !== null &&
  !isStatusUnder(b) &&
  !b.isLineWaiting &&
  (isStatusUnder(opened) || opened.feedback?.text !== b.feedback.text)

/**
 * Whether a row's block, `b`, brings a status under its buttons whose text its last form, `was`, did not draw, wherever
 * that form drew its status.
 */
export const bringsStatusUnder = (was: Block | undefined, b: Block): boolean =>
  b.kind === 'row' &&
  b.feedback !== null &&
  isStatusUnder(b) &&
  (was?.kind !== 'row' || was.feedback?.text !== b.feedback.text)

/**
 * The press that steps a row's panel to faint in this draw, from the row as last drawn, `last`, the open form a
 * closing row keeps, `closing`, the block, its status under the buttons, `under`, whether the draw follows the
 * person's input to it, and whether its panel shows whole, `isShown`. A panel that does not yet show whole fades as
 * `stepPanel` says without a press, as does the panel of a row that turns back from closing, or one a press already
 * stepped.
 */
export function panelPressOf(
  track: RowTrack,
  last: Tracked | undefined,
  closing: RowBlock | null,
  b: Block,
  under: UnderLine | null,
  now: number,
  isInput: boolean,
  isShown: boolean,
): PanelPress {
  if (!isInput) return null
  if (track.state === 'closing')
    return track.since === now && isShown && closing && addsTitleLine(closing, b) ? 'close' : null
  const isUnderNew = under?.since === now && under.isInput && bringsStatusUnder(last?.block, b)
  const isTurnedBack = last?.track.state === 'closing'

  return track.state === 'opening' && isUnderNew && !isShown && !isTurnedBack && last?.isPanelPressed !== true
    ? 'open'
    : null
}

/**
 * The panel's fade steps from a press, as `PanelPress` says. A panel that closes fades out from the next draw until its
 * box lets go of its height, `heldUntil`. A panel that opens on its `track` holds faint until a panel `height` px tall
 * would start to fade in, as its space is nearly open, then fades to full by the time the row is open.
 */
function pressedSteps(
  now: number,
  press: 'close' | 'open',
  heldUntil: number,
  track: RowTrack,
  height: number | undefined,
): PanelStep[] {
  const outAt = now + NEXT_FRAME_MS
  if (press === 'close')
    return [
      { at: now, from: 1, to: FAINT_OPACITY, ms: 0 },
      { at: outAt, from: FAINT_OPACITY, to: 0, ms: Math.max(0, heldUntil - outAt) },
    ]

  const delay = height === undefined ? HEIGHT_SETTLE_MS - ENTER_FADE_MS : enterDelayMs(height)
  const fadeAt = Math.max(outAt, track.since + NEXT_FRAME_MS + delay)
  const openAt = track.since + ROW_STATE_MS.opening

  return [
    { at: now, from: 0, to: FAINT_OPACITY, ms: 0 },
    { at: fadeAt, from: FAINT_OPACITY, to: 1, ms: Math.max(0, Math.min(ENTER_FADE_MS, openAt - fadeAt)) },
  ]
}

/**
 * The steps of a panel a press holds faint as its row opens, with its fade in, while it has not started by `now`,
 * moved to `underAt` when the status under its buttons starts to fade in later, as one the row's growing box pushed
 * down does (`pushUnder`). The panel and that status then fade in together, once the status's space is nearly open, so
 * the growing box never cuts it. The fade still ends by the time the row is open, when the panel draws whole.
 */
function fadeWithUnder(
  steps: PanelStep[] | null,
  track: RowTrack,
  underAt: number | null,
  now: number,
): PanelStep[] | null {
  const fade = steps?.at(-1)
  if (!steps || !fade || track.state !== 'opening' || underAt === null || fade.at <= now) return steps
  const at = Math.min(underAt, track.since + ROW_STATE_MS.opening - ENTER_FADE_MS)
  if (at <= fade.at) return steps

  return [...steps.slice(0, -1), { ...fade, at, ms: ENTER_FADE_MS }]
}

/**
 * A row's panel fade steps in this draw on its `track`, as `Tracked` says, from the row as last drawn, `last`, with
 * `height` the panel's measured height, and whether a press stepped them, as `press` does in this draw, with the panel's
 * box holding its height until `heldUntil`. `underAt` is when the status under its buttons starts to fade in. A panel
 * a press held faint while it waited for its space hides at once if its row closes, since it never showed whole. A row
 * that leaves while it opens keeps the opacity its panel shows as the leave starts, none while the panel waits for its
 * space, so the panel fades out with the row's box from where it is and its growing box never cuts lines that show
 * whole. A row listed again while it leaves turns its panel back from there (`stepsBackFromLeave`). A row that closes
 * while its panel fades in fades the panel out from the opacity it shows, or as its space shuts if the panel shows faint
 * in a space short of open (`isPanelFaintShort`). A panel that fades as an open row closes, as its row opens, or rests,
 * has none, as does one that turns back on its move's clock, such as a row Undo opened that closes again: its panel
 * then fades as its row's box shuts, not on the steps it opened with. A row that closes while it enters, before its
 * content starts to fade in (`isShown` false), hides its panel at once, so the panel never shows as the row's box
 * shuts.
 */
export function stepPanel(
  track: RowTrack,
  last: Tracked | undefined,
  now: number,
  height: number | undefined,
  press: PanelPress,
  heldUntil: number,
  underAt: number | null = null,
  isShown = true,
): { steps: PanelStep[] | null; isPressed: boolean } {
  const isStart = track.since === now
  const lastSteps = last?.panelSteps ?? null
  const none = { steps: null, isPressed: false }
  const isLeavingWhileOpening = isStart && track.state === 'leaving' && last?.track.state === 'opening'
  if (isLeavingWhileOpening && last) {
    const shown = panelShownOf(last.track, lastSteps, height ?? 0, now)
    return { steps: timed(now, shown, [{ to: shown, ms: 0 }]), isPressed: false }
  }
  if (track.state === 'leaving') return isStart ? none : { steps: lastSteps, isPressed: false }
  const isClosingUnshown = isStart && track.state === 'closing' && last?.track.state === 'entering' && !isShown
  if (isClosingUnshown) return { steps: timed(now, 0, [{ to: 0, ms: 0 }]), isPressed: false }
  if (track.state !== 'opening' && track.state !== 'closing') return none
  if (press) return { steps: pressedSteps(now, press, heldUntil, track, height), isPressed: true }
  const isListedAgain = isStart && track.state === 'opening' && last?.track.state === 'leaving' && last.opened !== null
  if (isListedAgain)
    return { steps: stepsBackFromLeave(now, last.glide, last.panelSpace, lastSteps, height ?? 0), isPressed: false }
  if (isStart && track.state === 'opening' && last?.track.state === 'closing' && last.opened !== null) {
    const from = lastSteps ? opacityAt(lastSteps, now) : closingShownOf(last.track, last.panelHeldUntil, now)
    return { steps: turnBackSteps(now, last.panelSpace, height ?? 0, from), isPressed: false }
  }
  if (isStart && track.state === 'closing' && last && isPanelFaintShort(last, height ?? 0, now) && lastSteps) {
    const steps = last.isPanelPressed ? timed(now, 0, [{ to: 0, ms: 0 }]) : faintCloseSteps(now, lastSteps)
    return { steps, isPressed: false }
  }
  const isClosingWhileFadingIn = isStart && track.state === 'closing' && last?.track.state === 'opening' && isShown
  if (isClosingWhileFadingIn && last) {
    const shown = panelShownOf(last.track, lastSteps, height ?? 0, now)
    return { steps: timed(now, shown, [{ to: 0, ms: LEAVE_FADE_MS }]), isPressed: false }
  }

  const isPressed = last?.isPanelPressed ?? false
  const isTurnedBack = last?.track.state !== track.state && !isPressed
  if (isStart || isTurnedBack) return none

  return { steps: isPressed ? fadeWithUnder(lastSteps, track, underAt, now) : lastSteps, isPressed }
}
