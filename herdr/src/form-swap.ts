import { easeOut } from '../../core/view/easing'
import { ENTER_FADE_MS, LEAVE_FADE_MS, enterDelayMs, leaveFaintMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import type { RowTrack } from '../../core/view/row-motion'
import { isOpenRow, isSettledRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import { isBackTo } from './form-back'
import { NEXT_FRAME_MS } from './block-glide'
import { spaceNow } from './panel-steps'
import type { PanelSpace } from './panel-steps'

/**
 * A row's change between its settled form and another, as it settles or as Undo brings it back. `from` is the form it
 * leaves, as last drawn, and `fromShown` the opacity its lines under the title showed then: less than 1 when a change
 * before this one had not yet shown them whole. Those lines, its mark when `isMarkFaded` says one form has a mark and
 * the other none, and its age when `isAgeSwapped` says their ages differ, fade out from the draw after `since`, while
 * the row's height holds, until `showsAt`: once they show under `FAINT_OPACITY`, counted from `leftAt`, the draw that
 * gave them that fade, or from the draw after `since` until that draw comes. `isSettled` is the form the row goes to. A
 * mark that turns into another takes its new form in the draw at `inAt`, with no fade, as the Codex tab's mark does, so
 * the mark's column never shows empty. `inAt` is the first draw of that form's lines, which show nothing until their
 * wait ends. It is null until the row draws that form, which a row the selection opens does only once the panel it
 * waits for has faded. `isOpenForm` says the form drawn at `inAt` is the open form, so its panel shows what its lines
 * show. `panelShown` is the opacity `from`'s panel showed as the change started, less than 1 while that panel still
 * waited or faded in as its row opened. `isUnderAtRest` says the status under `from`'s buttons was at rest as the
 * change started, so it fades out with `from`'s lines instead of on its own. `restIn` is the height the part of the
 * row's box under its title measured in that draw, which is still the old form's. `inWait` is the draw that set how
 * long the new form's lines wait, `from`, and that wait, `ms`: until the row's box is nearly at the new form's height,
 * so the edge of a box still growing never cuts them. It is null until a draw after `inAt` has the new form's measured
 * height, or `MEASURE_WAIT_MS` has passed. `isPressed` says a press ended that wait, as `pressSwap` does, so the lines
 * show at once. `isBack` says the change turned back to the lines it left while they still faded out, so they show
 * again at once, an open form's panel included.
 */
export type FormSwap = {
  from: RowBlock
  isSettled: boolean
  isMarkFaded: boolean
  isAgeSwapped: boolean
  since: number
  showsAt: number
  leftAt: number | null
  inAt: number | null
  isOpenForm: boolean
  fromShown: number
  panelShown: number
  isUnderAtRest: boolean
  restIn: number | undefined
  inWait: { from: number; ms: number; isPressed?: true } | null
  isBack?: true
}

/**
 * How a row's lines under its title, and its mark and age when `isMarkFaded` and `isAgeSwapped` say, draw while it
 * changes form: `from`'s in place of its own while they fade out, and the opacity of what it draws, with the length of
 * its fade. `panel` is the opacity `from`'s panel keeps while it fades out with them, when it showed less than whole,
 * and null otherwise. `isUnderAtRest` says the status under `from`'s buttons takes no fade of its own. `isWaiting` says
 * the lines of the form it takes wait hidden, at `WAIT_OPACITY`.
 */
export type SwapMotion = {
  from: RowBlock | null
  isMarkFaded: boolean
  isAgeSwapped: boolean
  opacity: number
  fadeMs: number
  panel: number | null
  isUnderAtRest: boolean
  isWaiting: boolean
}

/**
 * The opacity the lines of the form a change takes show at `now`: none until their wait ends, then fading in, or whole
 * at once after a press.
 */
const linesShownOf = (s: FormSwap, now: number): number =>
  s.inWait === null
    ? 0
    : s.inWait.isPressed
      ? 1
      : easeOut(Math.min(1, Math.max(0, (now - s.inWait.from - s.inWait.ms) / ENTER_FADE_MS)))

const endsAt = (s: FormSwap): number => (s.inWait === null ? Infinity : s.inWait.from + s.inWait.ms + ENTER_FADE_MS)

/**
 * How long a row's new form waits for its measured height after the draw after its first one. gpui-kit reports a size
 * after the frame that lays it out, and only when it changed, so a form as tall as the one it replaced never reports.
 */
const MEASURE_WAIT_MS = 100

/**
 * A row's form change in this draw, from its last one, the block it last drew, `was`, and the block the view gives it,
 * `b`, with the opacity the panel of `was` shows, `panelShown`, and whether the status under its buttons rests,
 * `isUnderAtRest`. A change that turns back while its lines still fade
 * out, to a form that draws the same lines, fades them back in at once. A form that comes back with other lines, as a
 * question the agent records again with new answers does, waits until the old lines have faded and its space is nearly
 * open, as any other change does, so the box still growing to hold it never cuts its lines.
 */
export function stepSwap(
  last: FormSwap | null,
  was: Block | undefined,
  b: Block,
  now: number,
  panelShown = 1,
  isUnderAtRest = false,
): FormSwap | null {
  if (b.kind !== 'row' || was?.kind !== 'row') return null
  const live = last !== null && now < endsAt(last) ? last : null
  const isSettled = isSettledRow(b)
  if (isSettled === (live ? live.isSettled : isSettledRow(was))) return live
  if (live?.inAt === null) {
    if (isBackTo(live, b))
      return {
        ...live,
        isSettled,
        showsAt: now,
        inAt: now - NEXT_FRAME_MS,
        isOpenForm: isOpenRow(b),
        inWait: { from: now, ms: 0 },
        isBack: true,
      }
    return {
      ...live,
      isSettled,
      isMarkFaded: live.isMarkFaded || (live.from.mark === null) !== (b.mark === null),
      isAgeSwapped: live.isAgeSwapped || live.from.age !== b.age,
    }
  }
  const isMarkFaded = (was.mark === null) !== (b.mark === null)
  const isAgeSwapped = was.age !== b.age
  const fromShown = live === null ? 1 : linesShownOf(live, now)
  const showsAt = now + NEXT_FRAME_MS + leaveFaintMs(fromShown)
  const swap = {
    from: was,
    isSettled,
    isMarkFaded,
    isAgeSwapped,
    since: now,
    showsAt,
    leftAt: null,
    inAt: null,
    isOpenForm: false,
    fromShown,
    panelShown,
    isUnderAtRest,
  }

  return { ...swap, restIn: undefined, inWait: null }
}

/**
 * A row's track as `stepRow` gives it, `track`, after the row as last drawn, `last`. A close that keeps the clock of
 * an Undo that turned back its settle (`isBack`) starts on its own instead, since the open form showed whole from that
 * turn, so the panel holds its space while it fades out, as any open row's does.
 */
export function closeAfterTurnBack(
  track: RowTrack | null,
  last: { track: RowTrack; swap: FormSwap | null } | undefined,
  now: number,
): RowTrack | null {
  const isClockKept = track?.state === 'closing' && last?.track.state === 'opening' && track.since === last.track.since
  const isShownWhole = last?.swap?.isBack === true && !last.swap.isSettled

  return track && isClockKept && isShownWhole ? { state: 'closing', since: now, hasOpenForm: track.hasOpenForm } : track
}

/** The change with `leftAt` set in the first draw after `since`, which starts its old lines' fade, timing `showsAt`. */
const leaveSwap = (s: FormSwap | null, now: number): FormSwap | null =>
  s !== null && s.inAt === null && s.leftAt === null && now > s.since
    ? { ...s, leftAt: now, showsAt: now + leaveFaintMs(s.fromShown) }
    : s

/**
 * The change with its new form's first draw set, once the row draws that form, `drawn`, and its old lines have faded,
 * with the height the part of the row's box under its title measured then, `rest`.
 */
export function takeSwap(last: FormSwap | null, drawn: Block, now: number, rest: number | undefined): FormSwap | null {
  const s = leaveSwap(last, now)
  const isTaken = s !== null && s.inAt === null && now >= s.showsAt && isSettledRow(drawn) === s.isSettled

  return isTaken ? { ...s, inAt: now, restIn: rest, isOpenForm: drawn.kind === 'row' && isOpenRow(drawn) } : s
}

/**
 * The change with the wait of its new form's lines set, in the first draw after `inAt` where the part of
 * the row's box under its title has measured the new form, `rest`, so the box has that height as its target: until
 * `space`, that part as the look springs it, is nearly at that height. A height that differs from the old form's by
 * no more than the height spring's rest distance is the old one measured again. A form that reports no new height
 * within `MEASURE_WAIT_MS` is taken as the old form's height.
 */
export function waitSwap(
  s: FormSwap | null,
  space: PanelSpace,
  rest: number | undefined,
  now: number,
): FormSwap | null {
  if (s?.inAt === null || s?.inAt === undefined || s.inWait !== null || now <= s.inAt) return s
  const isNewHeight =
    rest === undefined || s.restIn === undefined ? rest !== s.restIn : Math.abs(rest - s.restIn) > HEIGHT_SPRING.epsilon
  const isMeasured = isNewHeight || now >= s.inAt + NEXT_FRAME_MS + MEASURE_WAIT_MS
  if (!isMeasured) return s

  return { ...s, inWait: { from: now, ms: enterDelayMs(space.to, spaceNow(space, now)) } }
}

/**
 * The change with its new form's lines shown at once when `isPressed` says a press holds the row's panel faint while
 * they wait (`panelPressOf`, `isPanelFaint`): from the press's own draw, or, when the press came while the old lines still faded out,
 * from the draw after the new form's first, which drew them hidden as it took their place. The panel's own steps then
 * hold it faint and fade it in, so the press shows at once and the trunk beside the title, which fades with the panel,
 * never shows over lines still hidden.
 */
export function pressSwap(s: FormSwap | null, isPressed: boolean, now: number): FormSwap | null {
  const isWaiting =
    s !== null && s.inAt !== null && s.inAt < now && (s.inWait === null || now < s.inWait.from + s.inWait.ms)

  return isPressed && isWaiting ? { ...s, inWait: { from: now, ms: 0, isPressed: true } } : s
}

/** Until when a row that changes form holds its height: through its old lines' fade and its new form's first draw. */
export const swapHoldsUntil = (s: FormSwap | null, now: number): number =>
  s === null ? 0 : (s.inAt ?? Math.max(s.showsAt, now)) + NEXT_FRAME_MS

/** Until when the row the selection opens waits for a row's old lines to fade, or 0 once they have. */
export const swapWaitsUntil = (s: FormSwap | null): number => (s?.inAt === null ? s.showsAt + NEXT_FRAME_MS : 0)

/**
 * The opacity the lines of the form a change takes wait at, too faint to show. They take the place of the form it
 * leaves once that shows under `FAINT_OPACITY`, on the same elements, while gpui-kit still runs its fade to none there.
 * gpui-kit animates only a change of target, so a target of none would let that fade run on under the new lines.
 */
export const WAIT_OPACITY = 0.001

export function swapMotion(s: FormSwap | null, now: number): SwapMotion | null {
  if (s === null) return null
  const { from, isMarkFaded, isAgeSwapped } = s
  if (s.inAt === null) {
    const panel = s.panelShown < 1 ? s.panelShown : null

    return {
      from,
      isMarkFaded,
      isAgeSwapped,
      opacity: now === s.since ? s.fromShown : 0,
      fadeMs: LEAVE_FADE_MS,
      panel,
      isUnderAtRest: s.isUnderAtRest,
      isWaiting: false,
    }
  }
  const isWaiting = s.inWait === null || now < s.inWait.from + s.inWait.ms
  const fadeMs = s.inWait?.isPressed || isWaiting ? 0 : ENTER_FADE_MS

  return {
    from: null,
    isMarkFaded,
    isAgeSwapped,
    opacity: isWaiting ? WAIT_OPACITY : 1,
    fadeMs,
    panel: null,
    isUnderAtRest: false,
    isWaiting,
  }
}

/** The times a form change changes how it draws, so the look draws again then. */
export const swapTimes = (s: FormSwap | null): number[] =>
  s === null
    ? []
    : [
        s.since + NEXT_FRAME_MS,
        s.showsAt,
        ...(s.inAt === null ? [] : [s.inAt + NEXT_FRAME_MS, s.inAt + NEXT_FRAME_MS + MEASURE_WAIT_MS]),
        ...(s.inWait === null ? [] : [s.inWait.from + s.inWait.ms, endsAt(s)]),
      ]
