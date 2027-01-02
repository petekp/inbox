import { easeOut } from '../../core/view/easing'
import {
  ENTER_FADE_MS,
  FAINT_FADE_MS,
  FAINT_OPACITY,
  LEAVE_FADE_MS,
  enterDelayMs,
  leaveFaintMs,
} from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import type { RowTrack } from '../../core/view/row-motion'
import { isAnswerLine, isOpenRow, isSettledRow } from './blocks'
import type { Block, RowBlock } from './blocks'
import { isBackTo } from './form-back'
import { isRewritten } from './rewritten-row'
import { NEXT_FRAME_MS } from './block-glide'
import { spaceNow } from './panel-space'
import type { PanelSpace } from './panel-space'
import { timed } from './panel-steps'
import type { PanelStep } from './panel-steps'

/**
 * A row's change between its settled form and another, as it settles or as Undo brings it back. `from` is the form it
 * leaves, as last drawn, and `fromShown` the opacity its lines under the title showed then: less than 1 when a change
 * before this one had not yet shown them whole. Those lines, its mark when `isMarkFaded` says one form has a mark and
 * the other none, its age when `isAgeSwapped` says their ages differ, and its title when `isTitleSwapped` says one form
 * has the person's answer on that line, fade out from the draw after `since`, while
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
 * height, or `MEASURE_WAIT_MS` has passed. `titleMs` is the shorter wait of a title that changes with them, for its own
 * box alone, so the row names itself while the space under its title still opens. `isPressed` says a press ended that wait, as `pressSwap` does, so the lines
 * show at once. `isBack` says the change turned back to the lines it left while they still faded out, so they show
 * again at once, an open form's panel included. `isFaint` says the change came in a draw that follows the person's
 * input, as Dismiss or Undo shown at the press, so the new form's lines show at `FAINT_OPACITY` while they wait, as
 * content a press brings does (`faintWhileGrowingFades`), and the growing box cuts them only while they are that faint.
 */
export type FormSwap = {
  from: RowBlock
  isSettled: boolean
  isMarkFaded: boolean
  isAgeSwapped: boolean
  isTitleSwapped: boolean
  since: number
  showsAt: number
  leftAt: number | null
  inAt: number | null
  isOpenForm: boolean
  fromShown: number
  panelShown: number
  isUnderAtRest: boolean
  restIn: number | undefined
  inWait: { from: number; ms: number; titleMs: number; isPressed?: true } | null
  isBack?: true
  isFaint: boolean
}

/**
 * How a row's lines under its title, and its mark, age and title when `isMarkFaded`, `isAgeSwapped` and `isTitleSwapped` say, draw while it
 * changes form: `from`'s in place of its own while they fade out, and the opacity of what it draws, with the length of
 * its fade. `title` is how a title that changes with them draws. `panel` is the opacity `from`'s panel keeps while it fades out with them, when it showed less than whole,
 * and null otherwise. `isUnderAtRest` says the status under `from`'s buttons takes no fade of its own. `isWaiting` says
 * the lines of the form it takes wait for the row's space, at `waitShownOf`.
 */
export type SwapMotion = {
  from: RowBlock | null
  isMarkFaded: boolean
  isAgeSwapped: boolean
  isTitleSwapped: boolean
  opacity: number
  fadeMs: number
  title: { opacity: number; fadeMs: number }
  panel: number | null
  isUnderAtRest: boolean
  isWaiting: boolean
}

/**
 * When the lines of the form a change takes after the person's input (`isFaint`) show faint: from the draw after the
 * one that takes the form, since that draw moves the row's boxes to the new form's places in one step.
 */
const faintFrom = (s: FormSwap): number => (s.isFaint && s.inAt !== null ? s.inAt + NEXT_FRAME_MS : Infinity)

/** The opacity the lines of the form a change takes wait at: faint once `faintFrom` says, else too faint to show. */
const waitShownOf = (s: FormSwap, now: number): number => (now >= faintFrom(s) ? FAINT_OPACITY : WAIT_OPACITY)

/**
 * The opacity the lines of the form a change takes show at `now`: their wait's until it ends, then fading in from it,
 * or whole at once after a press.
 */
function linesShownOf(s: FormSwap, now: number): number {
  const isFaintBy = (at: number) => at >= faintFrom(s)
  if (s.inWait === null) return isFaintBy(now) ? FAINT_OPACITY : 0
  const waited = isFaintBy(s.inWait.from + s.inWait.ms) ? FAINT_OPACITY : 0
  if (s.inWait.isPressed) return 1

  return waited + (1 - waited) * easeOut(Math.min(1, Math.max(0, (now - s.inWait.from - s.inWait.ms) / ENTER_FADE_MS)))
}

/** When the new form shows whole, or Infinity until its height is measured. */
export const swapEndsAt = (s: FormSwap): number =>
  s.inWait === null ? Infinity : s.inWait.from + s.inWait.ms + ENTER_FADE_MS

/**
 * How long a row's new form waits for its measured height after the draw after its first one. gpui-kit reports a size
 * after the frame that lays it out, and only when it changed, so a form as tall as the one it replaced never reports.
 */
const MEASURE_WAIT_MS = 100

/** The age a row shows, or null for a row with none or whose age is hidden. */
const shownAgeOf = (r: RowBlock): string | null => (r.isAgeHidden ? null : r.age)

/** Whether the age a row shows, or the source it draws under its title, differs between two of its forms. */
const isAgeChanged = (a: RowBlock, b: RowBlock): boolean => shownAgeOf(a) !== shownAgeOf(b) || a.source !== b.source

/**
 * Whether a settled row, `was`, goes on as a closed row, `b`, whose status reads the same words, as a sent answer does
 * once its Cancel ends. Both forms draw those words in one place, so the row changes nothing.
 */
const keepsResult = (was: RowBlock, b: RowBlock): boolean =>
  was.settled !== null &&
  !isAnswerLine(was) &&
  was.feedback === null &&
  !isOpenRow(b) &&
  b.feedback?.text === was.settled.label

/**
 * A row's form change in this draw, from its last one, the block it last drew, `was`, and the block the view gives it,
 * `b`, with the opacity the panel of `was` shows, `panelShown`, whether the status under its buttons rests,
 * `isUnderAtRest`, and whether the draw follows the person's input to the row, `isInput`. A change that turns back while its lines still fade
 * out, to a form that draws the same lines, fades them back in at once. A form that comes back with other lines, as a
 * question the agent records again with new answers does, waits until the old lines have faded and its space is nearly
 * open, as any other change does, so the box still growing to hold it never cuts its lines. An open row the agent
 * rewrites (`isRewritten`) changes its lines the same way.
 */
export function stepSwap(
  last: FormSwap | null,
  was: Block | undefined,
  b: Block,
  now: number,
  panelShown = 1,
  isUnderAtRest = false,
  isInput = false,
): FormSwap | null {
  if (b.kind !== 'row' || was?.kind !== 'row') return null
  const live = last !== null && now < swapEndsAt(last) ? last : null
  const isSettled = isSettledRow(b)
  const isFormKept = isSettled === (live ? live.isSettled : isSettledRow(was))
  const isRewrite = isFormKept && live?.inAt !== null && isRewritten(was, b)
  if (isFormKept && !isRewrite) return live
  if (live === null && keepsResult(was, b)) return null
  if (live?.inAt === null) {
    if (isBackTo(live, b))
      return {
        ...live,
        isSettled,
        showsAt: now,
        inAt: now - NEXT_FRAME_MS,
        isOpenForm: isOpenRow(b),
        inWait: { from: now, ms: 0, titleMs: 0 },
        isBack: true,
      }
    return {
      ...live,
      isSettled,
      isMarkFaded: live.isMarkFaded || (live.from.mark === null) !== (b.mark === null),
      isAgeSwapped: live.isAgeSwapped || isAgeChanged(live.from, b),
      isTitleSwapped: isAnswerLine(live.from) !== isAnswerLine(b),
      isFaint: live.isFaint || isInput,
    }
  }
  const isMarkFaded = (was.mark === null) !== (b.mark === null)
  const isAgeSwapped = isAgeChanged(was, b)
  const isTitleSwapped = isAnswerLine(was) !== isAnswerLine(b)
  const fromShown = live === null ? 1 : linesShownOf(live, now)
  const showsAt = now + NEXT_FRAME_MS + leaveFaintMs(fromShown)
  const swap = {
    from: was,
    isSettled,
    isMarkFaded,
    isAgeSwapped,
    isTitleSwapped,
    since: now,
    showsAt,
    leftAt: null,
    inAt: null,
    isOpenForm: false,
    fromShown,
    panelShown,
    isUnderAtRest,
    isFaint: isInput,
  }

  return { ...swap, restIn: undefined, inWait: null }
}

/**
 * Whether a change turned back to the open form it left while that form's lines still faded out (`isBack`), so the
 * row's box still holds the open form's height and the row opens again without waiting for another row's close.
 */
export const isTurnedBackOpen = (s: FormSwap | null): boolean => s?.isBack === true && !s.isSettled

/** Whether a change turned back to the open form (`isTurnedBackOpen`) whose panel showed whole as the change started. */
const isBackWhole = (s: FormSwap | null): boolean => isTurnedBackOpen(s) && s !== null && s.panelShown >= 1

/**
 * A row's track as `stepRow` gives it, `track`, after the row as last drawn, `last`. A close that keeps the clock of
 * an Undo that turned back its settle starts on its own instead when the open form showed whole from that turn
 * (`isBackWhole`), so the panel holds its space while it fades out, as any open row's does.
 */
export function closeAfterTurnBack(
  track: RowTrack | null,
  last: { track: RowTrack; swap: FormSwap | null } | undefined,
  now: number,
): RowTrack | null {
  const isClockKept = track?.state === 'closing' && last?.track.state === 'opening' && track.since === last.track.since
  const isShownWhole = isBackWhole(last?.swap ?? null)

  return track && isClockKept && isShownWhole ? { state: 'closing', since: now, hasOpenForm: track.hasOpenForm } : track
}

/** The change with `leftAt` set in the first draw after `since`, which starts its old lines' fade, timing `showsAt`. */
export const leaveSwap = (s: FormSwap | null, now: number): FormSwap | null =>
  s !== null && s.inAt === null && s.leftAt === null && now > s.since
    ? { ...s, leftAt: now, showsAt: now + leaveFaintMs(s.fromShown) }
    : s

/**
 * The change with its new form's first draw set, once the row draws that form, `drawn`, and its old lines have faded,
 * with the height the part of the row's box under its title measured then, `rest`.
 */
export function takeSwap(s: FormSwap | null, drawn: Block, now: number, rest: number | undefined): FormSwap | null {
  const isTaken = s !== null && s.inAt === null && now >= s.showsAt && isSettledRow(drawn) === s.isSettled

  return isTaken ? { ...s, inAt: now, restIn: rest, isOpenForm: drawn.kind === 'row' && isOpenRow(drawn) } : s
}

/** Whether the part of the row's box under its title, `rest`, has measured the form a change takes, or has had its time to. */
function isFormMeasured(s: FormSwap, rest: number | undefined, now: number): boolean {
  if (s.inAt === null || now <= s.inAt) return false
  const isNewHeight =
    rest === undefined || s.restIn === undefined ? rest !== s.restIn : Math.abs(rest - s.restIn) > HEIGHT_SPRING.epsilon

  return isNewHeight || now >= s.inAt + NEXT_FRAME_MS + MEASURE_WAIT_MS
}

/**
 * Whether a row Undo opens again has yet to measure its open form, so its box has no new height to go to. A row that
 * closes for it keeps its height until then, so both boxes start to move in one draw however slow the draws are.
 */
export const isReopenUnmeasured = (s: FormSwap | null, rest: number | undefined, now: number): boolean =>
  s !== null && !s.isSettled && s.isBack !== true && s.inWait === null && !isFormMeasured(s, rest, now)

/**
 * The change with the wait of its new form's lines set, in the first draw after `inAt` where the part of
 * the row's box under its title has measured the new form, `rest`, so the box has that height as its target: until
 * `space`, that part as the look springs it, is nearly at that height. A height that differs from the old form's by
 * no more than the height spring's rest distance is the old one measured again. A form that reports no new height
 * within `MEASURE_WAIT_MS` is taken as the old form's height. A title that changes with its lines waits for its own
 * box too, `titleMs`.
 */
export function waitSwap(
  s: FormSwap | null,
  space: PanelSpace,
  rest: number | undefined,
  now: number,
  titleMs: number,
): FormSwap | null {
  if (s === null || s.inWait !== null || !isFormMeasured(s, rest, now)) return s

  return { ...s, inWait: { from: now, ms: Math.max(titleMs, enterDelayMs(space.to, spaceNow(space, now))), titleMs } }
}

/**
 * The change with its new form's lines shown at once when `isPressed` says a press holds the row's panel faint while
 * they wait (`panelPressOf`, `isPanelFaint`): from the press's own draw, or, when the press came while the old lines still faded out,
 * from the draw after the new form's first, which drew them hidden as it took their place. The panel's own steps then
 * hold it faint and fade it in, so the press shows at once.
 */
export function pressSwap(s: FormSwap | null, isPressed: boolean, now: number): FormSwap | null {
  const isWaiting =
    s !== null && s.inAt !== null && s.inAt < now && (s.inWait === null || now < s.inWait.from + s.inWait.ms)

  return isPressed && isWaiting ? { ...s, inWait: { from: now, ms: 0, titleMs: 0, isPressed: true } } : s
}

/** Until when a row that changes form holds its height: through its old lines' fade and its new form's first draw. */
export const swapHoldsUntil = (s: FormSwap | null, now: number): number =>
  s === null ? 0 : (s.inAt ?? Math.max(s.showsAt, now)) + NEXT_FRAME_MS

/** Until when the row the selection opens waits for a row's old lines to fade, or 0 once they have. */
export const swapWaitsUntil = (s: FormSwap | null): number => (s?.inAt === null ? s.showsAt + NEXT_FRAME_MS : 0)

/**
 * The opacity the lines of the form a change takes wait at, too faint to show, unless the change follows the person's
 * input (`isFaint`). They take the place of the form it
 * leaves once that shows under `FAINT_OPACITY`, on the same elements, while gpui-kit still runs its fade to none there.
 * gpui-kit animates only a change of target, so a target of none would let that fade run on under the new lines.
 */
export const WAIT_OPACITY = 0.001

export function swapMotion(s: FormSwap | null, now: number): SwapMotion | null {
  if (s === null) return null
  const { from, isMarkFaded, isAgeSwapped, isTitleSwapped } = s
  if (s.inAt === null) {
    const panel = s.panelShown < 1 ? s.panelShown : null
    const leaving = { opacity: now === s.since ? s.fromShown : 0, fadeMs: LEAVE_FADE_MS }

    return {
      from,
      isMarkFaded,
      isAgeSwapped,
      isTitleSwapped,
      ...leaving,
      title: leaving,
      panel,
      isUnderAtRest: s.isUnderAtRest,
      isWaiting: false,
    }
  }
  const isWaitingFor = (ms: number): boolean => s.inWait === null || now < s.inWait.from + ms
  const isWaiting = isWaitingFor(s.inWait?.ms ?? 0)
  const isFaint = now >= faintFrom(s)
  const shown = (waits: boolean) => ({
    opacity: waits ? waitShownOf(s, now) : 1,
    fadeMs: s.inWait?.isPressed ? 0 : waits ? (isFaint ? FAINT_FADE_MS : 0) : ENTER_FADE_MS,
  })

  return {
    from: null,
    isMarkFaded,
    isAgeSwapped,
    isTitleSwapped,
    ...shown(isWaiting),
    title: shown(isWaitingFor(s.inWait?.titleMs ?? 0)),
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
        ...(s.inWait === null ? [] : [s.inWait.from + s.inWait.titleMs, s.inWait.from + s.inWait.ms, swapEndsAt(s)]),
      ]

/**
 * The fade steps of the panel of a row that comes back open from its settled form, as Undo brings it, while that
 * change, `swap`, is live: the panel shows what the open form's lines show. It shows nothing from their first draw
 * until their wait for the row's space ends (`waitSwap`), or `FAINT_OPACITY` from `faintFrom` when the change follows
 * the person's input, then fades in with them, so it never trails them. A change
 * that turned back to the open form (`isBack`) shows its panel whole at once when it showed whole as the change started,
 * and its steps say so, so a close after it holds the panel's space (`isBackWhole`). That panel eases
 * back with the lines from what its fade out had reached. One whose panel still waited or
 * faded in as its row opened goes on as any opening row's panel does. A form Undo brought back closed has no panel, so a row the selection then opens shows
 * its panel as any opening row does. A press that ended the lines' wait keeps its own steps. `isWithLines` says the
 * panel shows what the open form's lines show, which the row's form fades as a whole.
 */
export function swapPanelSteps(
  track: RowTrack,
  swap: FormSwap | null,
  now: number,
): { steps: PanelStep[]; isWithLines: boolean } | null {
  const isOpen = track.state === 'opening' || track.state === 'open'
  if (!isOpen || swap === null || swap.isSettled) return null
  if (isBackWhole(swap)) return { steps: timed(now, 1, [{ to: 1, ms: 0 }]), isWithLines: true }
  if (swap.isBack === true) return null
  if (swap.inAt === null || !swap.isOpenForm || swap.inWait?.isPressed === true) return null
  const wait = swap.inWait
  const faintAt = faintFrom(swap)
  const isFaint = faintAt < (wait === null ? Infinity : wait.from + wait.ms)
  const waited = isFaint ? FAINT_OPACITY : 0
  const held = [
    { at: swap.inAt, from: 0, to: 0, ms: 0 },
    ...(isFaint ? [{ at: faintAt, from: 0, to: FAINT_OPACITY, ms: FAINT_FADE_MS }] : []),
  ]
  const steps = wait === null ? held : [...held, { at: wait.from + wait.ms, from: waited, to: 1, ms: ENTER_FADE_MS }]

  return { steps, isWithLines: true }
}
