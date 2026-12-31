import {
  ENTER_FADE_MS,
  FAINT_OPACITY,
  drawsPanel,
  LEAVE_FADE_MS,
  moveMs,
  enterDelayMs,
  turnBackFades,
  faintCloseFades,
  faintWhileGrowingFades,
} from '../../core/view/row-motion'
import type { FadeStep, RowState, RowTrack } from '../../core/view/row-motion'
import { HEIGHT_SETTLE_MS } from '../../core/view/springs'
import { easeOut, eased } from '../../core/view/easing'
import { NEXT_FRAME_MS } from './block-glide'
import type { Glide } from './block-glide'
import { isOpenRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import { isStatusUnder } from './held-line'
import { isBackTo } from './form-back'
import type { FormSwap } from './form-swap'
import { spaceNow } from './panel-space'
import type { PanelSpace } from './panel-space'
import type { Tracked } from './tracks'
import type { UnderLine } from './under-line'

/**
 * One step of a panel's fade as its row turns back, closes while faint or takes a press, with when it starts and the
 * opacity it starts from. A step of no length still lasts a frame, so the look draws it before the next step starts.
 */
export type PanelStep = FadeStep & { at: number; from: number }

export function timed(now: number, from: number, fades: readonly FadeStep[]): PanelStep[] {
  let at = now
  let opacity = from

  return fades.map(step => {
    const started = { ...step, at, from: opacity }
    at += Math.max(step.ms, NEXT_FRAME_MS)
    opacity = step.to
    return started
  })
}

/** The fade steps of a panel turned back in this draw at `opacity`, as `turnBackFades` says, with its space at `space`. */
const turnBackSteps = (
  now: number,
  space: PanelSpace | null,
  height: number,
  opacity: number,
  titleOpensMs: number,
): PanelStep[] =>
  timed(now, opacity, turnBackFades(height, space ? spaceNow(space, now) : { x: height, v: 0 }, opacity, titleOpensMs))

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

/** The opacity a panel's fade `steps` draw at `now`. */
function opacityAt(steps: PanelStep[], now: number): number {
  const step = steps.findLast(s => s.at <= now) ?? steps[0]
  if (!step) return 0
  const share = step.ms > 0 ? Math.min(1, Math.max(0, (now - step.at) / step.ms)) : 1

  return step.from + (step.to - step.from) * eased(share, step.isEasedIn)
}

/**
 * The opacity a row's panel shows at `now` after its last draw, `t`: whole, unless the row opens, when the panel shows
 * nothing while it waits for its space, `height` px, to be nearly open (`panelFadeFromOf`), then fades in, or follows
 * the fade steps of a panel turned back or pressed.
 */
export function panelShownOf(
  t: Pick<Tracked, 'track' | 'panelSteps' | 'panelFadeFrom'>,
  height: number,
  now: number,
): number {
  if (t.track.state !== 'opening') return 1
  if (t.panelSteps) return opacityAt(t.panelSteps, now)

  return easeOut(Math.min(1, Math.max(0, (now - fadeInAt(t, height)) / ENTER_FADE_MS)))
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

/**
 * When an opening row's panel, `height` px tall, with no fade steps, starts to fade in on its `track`: once its space
 * is nearly open, counted from the row's start and from the last draw before then that aimed the row's rest space,
 * `space`, elsewhere, as a reply field that opens does. The paint waits for the row's content box so (`panelFadeEl`). A
 * fade that started by the last draw, at `drawnAt`, keeps its start, since a later aim no longer stops it. Null for a
 * row that does not open or whose panel has no height yet.
 */
export function panelFadeFromOf(
  track: RowTrack,
  last: Tracked | undefined,
  space: PanelSpace,
  height: number,
  drawnAt: number,
): number | null {
  if (track.state !== 'opening' || height <= 0) return null
  const was = last?.track.state === 'opening' && last.track.since === track.since ? last.panelFadeFrom : null
  if (was !== null && was !== undefined && was <= drawnAt) return was

  return Math.max(track.since + NEXT_FRAME_MS, space.at) + enterDelayMs(height)
}

/**
 * Whether a row's panel, `height` px tall, shows whole at `now` after its last draw, `t`: an entering row's once its
 * content, `contentHeight` px, starts to fade in, an open row's, and an opening row's once its fade in has started
 * and it no longer holds faint in a space short of open (`isPanelFaintShort`).
 */
export function panelShowsWhole(t: Tracked, height: number, contentHeight: number, now: number): boolean {
  if (height <= 0) return false
  if (t.track.state === 'entering') {
    const contentFadesAt = (t.glide?.opensAt ?? t.track.since) + NEXT_FRAME_MS + enterDelayMs(contentHeight)
    return drawsPanel(t.track) && t.glide?.box === 'open' && t.glide.isShown && now >= contentFadesAt
  }
  if (t.track.state !== 'open' && t.track.state !== 'opening') return false
  const fadesAt = t.panelSteps ? t.track.since : fadeInAt(t, height)

  return t.track.state === 'open' || (now >= fadesAt && !isPanelFaintShort(t, height, now))
}

/** When an opening row's panel with no fade steps starts to fade in, as `panelFadeFromOf` says. */
const fadeInAt = (t: Pick<Tracked, 'track' | 'panelFadeFrom'>, height: number): number =>
  t.panelFadeFrom ?? t.track.since + NEXT_FRAME_MS + enterDelayMs(height)

/** Whether an opening row's panel still holds faint in its fade steps at `now`, short of its last step. */
export const isPanelFaint = (t: Pick<Tracked, 'track' | 'panelSteps'>, now: number): boolean =>
  t.track.state === 'opening' && t.panelSteps !== null && now < (t.panelSteps.at(-1)?.at ?? now)

/**
 * Whether an opening row's panel shows faint at `now` while its space, `height` px when open, is short of open: it
 * holds faint in its fade steps, or its fade back in has not yet passed `FAINT_OPACITY`. A row closed then shuts its
 * space at once, and the panel fades out as the space shuts (`faintCloseFades`), as the Codex tab's `isFaintShort` does.
 */
function isPanelFaintShort(t: Pick<Tracked, 'track' | 'panelSteps' | 'panelSpace'>, height: number, now: number) {
  if (isPanelFaint(t, now)) return true

  return (
    t.track.state === 'opening' &&
    t.panelSteps !== null &&
    isSpaceShort(t, height, now) &&
    opacityAt(t.panelSteps, now) <= FAINT_OPACITY
  )
}

const isSpaceShort = (t: Pick<Tracked, 'panelSpace'>, height: number, now: number): boolean =>
  t.panelSpace !== null && enterDelayMs(height, spaceNow(t.panelSpace, now)) > 0

/**
 * How long the panel of a row that closes at `now` fades out, after its last draw, `t`: `LEAVE_FADE_MS`, or for a panel
 * that turned back and still eases in while its space is short of open, the share of it that the panel shows. So a
 * panel at a quarter of its opacity is gone in a quarter of the time, while the edge of its space still cuts its lines.
 */
export function closeFadeMs(t: Tracked, height: number, now: number): number {
  const isEasingIn = t.track.state === 'opening' && t.panelSteps?.findLast(s => s.at <= now)?.isEasedIn === true

  return isEasingIn && isSpaceShort(t, height, now) ? LEAVE_FADE_MS * panelShownOf(t, height, now) : LEAVE_FADE_MS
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

/** Whether a turned-back panel holds faint for its title (`turnBackFades`). */
const waitsForTitle = (steps: PanelStep[] | null): boolean => steps?.[0]?.isEasedIn === true && steps.length > 1

/**
 * The press that steps a row's panel to faint in this draw, from the row as last drawn, `last`, the open form a
 * closing row keeps, `closing`, the block, its status under the buttons, `under`, whether the draw follows the
 * person's input to it, and whether its panel shows whole, `isShown`. A panel that does not yet show whole fades as
 * `stepPanel` says without a press, as does the panel of a row that turns back from closing, one that then waits for
 * its title, or one a press already stepped.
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
  const isHeldForTitle = last?.swap === null && waitsForTitle(last.panelSteps)

  return track.state === 'opening' &&
    isUnderNew &&
    !isShown &&
    !isTurnedBack &&
    !isHeldForTitle &&
    last?.isPanelPressed !== true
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
  const openAt = track.since + moveMs(track)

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
  const at = Math.min(underAt, track.since + moveMs(track) - ENTER_FADE_MS)
  if (at <= fade.at) return steps

  return [...steps.slice(0, -1), { ...fade, at, ms: ENTER_FADE_MS }]
}

/**
 * A pressed panel's steps as its row closes on its move's clock: hidden at once while it still shows faint, else faded
 * out from the opacity it shows.
 */
const pressedCloseSteps = (now: number, shown: number): PanelStep[] =>
  shown <= FAINT_OPACITY ? timed(now, 0, [{ to: 0, ms: 0 }]) : timed(now, shown, [{ to: 0, ms: LEAVE_FADE_MS }])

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
  titleFadesAt = now,
): { steps: PanelStep[] | null; isPressed: boolean } {
  const isStart = track.since === now
  const lastSteps = last?.panelSteps ?? null
  const none = { steps: null, isPressed: false }
  const isLeavingWhileOpening = isStart && track.state === 'leaving' && last?.track.state === 'opening'
  if (isLeavingWhileOpening && last) {
    const shown = panelShownOf(last, height ?? 0, now)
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
    return { steps: turnBackSteps(now, last.panelSpace, height ?? 0, from, titleFadesAt - now), isPressed: false }
  }
  if (isStart && track.state === 'closing' && last && isPanelFaintShort(last, height ?? 0, now) && lastSteps) {
    const steps = last.isPanelPressed ? timed(now, 0, [{ to: 0, ms: 0 }]) : faintCloseSteps(now, lastSteps)
    return { steps, isPressed: false }
  }
  const isClosingWhileFadingIn = isStart && track.state === 'closing' && last?.track.state === 'opening' && isShown
  if (isClosingWhileFadingIn && last) {
    const shown = panelShownOf(last, height ?? 0, now)
    return { steps: timed(now, shown, [{ to: 0, ms: closeFadeMs(last, height ?? 0, now) }]), isPressed: false }
  }

  const isPressed = last?.isPanelPressed ?? false
  const isPressedOpenClosing = isPressed && last?.track.state === 'opening' && track.state === 'closing'
  if (isPressedOpenClosing && lastSteps)
    return { steps: pressedCloseSteps(now, opacityAt(lastSteps, now)), isPressed: false }
  const isTurnedBack = last?.track.state !== track.state && !isPressed
  if (isStart || isTurnedBack) return none

  return { steps: isPressed ? fadeWithUnder(lastSteps, track, underAt, now) : lastSteps, isPressed }
}
