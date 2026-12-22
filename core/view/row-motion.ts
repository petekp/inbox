import {
  CUT_OPACITY,
  ENTER_FADE_MS,
  FADE_MS,
  FAINT_FADE_MS,
  FAINT_OPACITY,
  LEAVE_FADE_MS,
  LEAVE_FAINT_MS,
  LINE_MOVE_MS,
  SLIDE_PX,
  enterDelayMs,
  faintCloseFades,
  faintWhileGrowingFades,
  leaveFaintMs,
  lineMoveShare,
  slideOffset,
  titleFades,
  titleSwapMs,
  turnBackFades,
} from './row-fade'
import type { FadeStep, TitleFade } from './row-fade'
import { HEIGHT_SETTLE_MS } from './springs'

export {
  CUT_OPACITY,
  ENTER_FADE_MS,
  FADE_MS,
  FAINT_FADE_MS,
  FAINT_OPACITY,
  LEAVE_FADE_MS,
  LINE_MOVE_MS,
  SLIDE_PX,
  enterDelayMs,
  faintCloseFades,
  faintWhileGrowingFades,
  leaveFaintMs,
  lineMoveShare,
  slideOffset,
  titleFades,
  titleSwapMs,
  turnBackFades,
}
export type { FadeStep, TitleFade }

/**
 * A row's state. The resting states draw one form: `closed` its line, `open` its line and panel, `settled` its
 * settled line, `undoing` that line while an Undo press is out. The moving states animate toward a form, and each
 * keeps what it moves away from drawn: `closing` keeps the panel, and `leaving` keeps the row's last form while it fades
 * and collapses. `settling` keeps the form it leaves drawn while its lines fade out (`drawsFormLeft`).
 */
export type RowState =
  'entering' | 'closed' | 'opening' | 'open' | 'closing' | 'settling' | 'settled' | 'undoing' | 'leaving'

/** The form the tab wants a row in now: from the view, the open row, and an Undo press. `gone` once it is not drawn. */
export type RowTarget = 'closed' | 'open' | 'settled' | 'undoing' | 'gone'

/**
 * A row's state, when it entered it, and whether its open form is part of its move: `hasOpenForm` holds for an open
 * row, one opening or growing in open, and a row closing, settling or leaving from the open form. `entersSettled` marks
 * a row growing in settled, and `leavesSettled` a row opening or closing from its settled form, as after Undo. A row
 * Undo brought back that opens or closes before its settled form shows faint keeps that fade: it moves as if Undo had
 * moved it there, from when Undo did (`isSettledFormFading`). `entersFaint` marks a line growing in, or a row changing
 * form, that a press or its answer brought (`enteredByPress`).
 */
export type RowTrack = {
  state: RowState
  since: number
  hasOpenForm: boolean
  entersSettled?: true
  leavesSettled?: true
  entersFaint?: true
}

/**
 * Whether a row draws the open row's panel in the form it takes: while its open form is part of its move, except as it
 * settles, when the panel belongs to the form it leaves (`drawsFormLeft`). A closing or leaving row keeps the panel
 * drawn while it fades out, and its height shrinks once the fade ends.
 */
export const drawsPanel = (track: RowTrack): boolean => track.hasOpenForm && track.state !== 'settling'

const swapsForm = (track: RowTrack): boolean => track.state === 'settling' || track.leavesSettled === true

/**
 * Whether a row that changes between its settled form and another, as it settles or as Undo brings it back, still
 * draws the form it leaves, over the form it takes: until its move ends. The lines of the form it leaves fade out over
 * `LEAVE_FADE_MS` while its height holds, until they show under `FAINT_OPACITY` (`leaveFaintMs`). Then the height
 * moves to the new form's and the new form's lines fade in while the old ones finish their fade, so no line pops in
 * either direction and the space never shows empty for the old fade's faint end.
 */
export const drawsFormLeft = (track: RowTrack, now: number): boolean =>
  swapsForm(track) && now - track.since < moveMs(track)

/**
 * A row's drawn track and the form it leaves, `left`, which the look draws over the form it takes while `drawsFormLeft`
 * holds: `last`, the form the look drew before, when it differs from the form the row takes (`isFormChanged`). A move
 * that keeps the change's start keeps the form it leaves. A change turned back before that form shows faint draws its
 * new form at once, so the lines it leaves fade back in place. A row turned back to an open form whose panel draws
 * other lines (`isSameLines` false) keeps the form it leaves fading instead, on that fade's clock, as a row Undo
 * brought back does: its height holds until that form shows faint, and its new lines then wait for their space, so the
 * growing edge never cuts them.
 */
export function stepFormLeft<E>(
  before: { track: RowTrack; left?: E } | undefined,
  track: RowTrack,
  last: E | undefined,
  now: number,
  isFormChanged: (last: E) => boolean,
  isSameLines: (left: E) => boolean,
): { track: RowTrack; left?: E } {
  const leaves = (left: E | undefined) => (left === undefined ? { track } : { track, left })
  if (!drawsFormLeft(track, now)) return { track }
  if (before?.track.since === track.since) return leaves(before.left)
  const left = before?.left
  const isLeftFading = before !== undefined && left !== undefined && now - before.track.since < LEAVE_FAINT_MS
  if (isLeftFading && track.state === 'opening' && !isSameLines(left))
    return { track: { ...track, since: before.track.since }, left }
  if (isLeftFading) return { track }

  return leaves(last !== undefined && isFormChanged(last) ? last : undefined)
}

/** How long each state's fade lasts, in ms. Resting states are 0. */
export const ROW_FADE_MS: Record<RowState, number> = {
  entering: ENTER_FADE_MS,
  opening: ENTER_FADE_MS,
  closing: LEAVE_FADE_MS,
  settling: FADE_MS,
  leaving: LEAVE_FADE_MS,
  closed: 0,
  open: 0,
  settled: 0,
  undoing: 0,
}

/**
 * How long each moving state lasts, in ms: until its height spring and its fade have both come to rest, so a row
 * keeps what it moves away from drawn while any of it shows. A leaving or closing row's spring starts once its fade
 * ends. Resting states are 0.
 */
export const ROW_STATE_MS: Record<RowState, number> = Object.fromEntries(
  Object.entries(ROW_FADE_MS).map(([state, fadeMs]) => {
    const springStarts = state === 'leaving' || state === 'closing' ? LEAVE_FADE_MS : 0

    return [state, fadeMs > 0 ? Math.max(fadeMs, springStarts + HEIGHT_SETTLE_MS) : 0]
  }),
) as Record<RowState, number>

type Form = Exclude<RowTarget, 'undoing'>

export function isMoving(state: RowState): boolean {
  return ROW_STATE_MS[state] > 0
}

/**
 * How long a row's move lasts, in ms: its state's length, and `LEAVE_FADE_MS` more while the form it leaves fades. That
 * covers the hold until the form shows faint, and the rest of its fade, under the form it takes.
 */
export const moveMs = (track: RowTrack): number =>
  ROW_STATE_MS[track.state] + (isMoving(track.state) && swapsForm(track) ? LEAVE_FADE_MS : 0)

/**
 * A row's next track, at each draw. A new target starts the move toward it from wherever the row is drawn. A moving
 * state comes to rest once its length has passed, so an animation that never reports its end cannot hold a row.
 * `isNew` grows a row the view just brought in, in any form; any other row the tab has not drawn yet shows its form at
 * once. With `isReduced`, every move ends in the draw that starts it. Null when the row is no longer drawn.
 */
export function stepRow(
  track: RowTrack | undefined,
  target: RowTarget,
  now: number,
  isNew = false,
  isReduced = false,
): RowTrack | null {
  const form: Form = target === 'undoing' ? 'settled' : target
  if (!track) {
    if (isNew && !isReduced && form !== 'gone') return entering(form, now)
    return rest(undefined, form, target, now)
  }
  const next = formOf(track) === form ? track : moveToward(track, form, now)
  if (isMoving(next.state) && !isReduced && now - next.since < moveMs(next)) return next

  return rest(next, form, target, now)
}

/**
 * `track` as `stepRow` gave it for a row, or a line of a row, whose press is out or just answered. A line that starts
 * to grow in there, or a row that starts to change form, as Undo shown at its press brings back the open form, shows
 * what it brings at `FAINT_OPACITY` in that draw, so the press shows at once, faint enough that the edge of its growing
 * space may cut it. It fades to full once its space is nearly open, through `faintWhileGrowingFades`.
 */
export const enteredByPress = (track: RowTrack | null, now: number): RowTrack | null =>
  track !== null && !track.entersFaint && track.since === now && (track.state === 'entering' || swapsForm(track))
    ? { ...track, entersFaint: true }
    : track

function entering(form: Exclude<Form, 'gone'>, now: number): RowTrack {
  const track: RowTrack = { state: 'entering', since: now, hasOpenForm: form === 'open' }

  return form === 'settled' ? { ...track, entersSettled: true } : track
}

function formOf({ state, hasOpenForm, entersSettled }: RowTrack): Form {
  switch (state) {
    case 'entering':
      return entersSettled ? 'settled' : hasOpenForm ? 'open' : 'closed'
    case 'opening':
    case 'open':
      return 'open'
    case 'closing':
    case 'closed':
      return 'closed'
    case 'settling':
    case 'settled':
    case 'undoing':
      return 'settled'
    case 'leaving':
      return 'gone'
  }
}

/** Whether a row Undo brought back still fades out its settled form, before the form it takes starts over it. */
const isSettledFormFading = (track: RowTrack, now: number): boolean =>
  track.leavesSettled === true && now - track.since < LEAVE_FAINT_MS

function moveToward(track: RowTrack, form: Form, now: number): RowTrack {
  const leaves = formOf(track) === 'settled' ? { leavesSettled: true as const } : {}
  switch (form) {
    case 'open':
      if (isSettledFormFading(track, now)) return { ...track, state: 'opening', hasOpenForm: true }
      return { state: 'opening', since: now, hasOpenForm: true, ...leaves }
    case 'closed':
      if (isSettledFormFading(track, now)) return { ...track, state: 'closing' }
      return track.state === 'leaving'
        ? entering('closed', now)
        : { state: 'closing', since: now, hasOpenForm: track.hasOpenForm, ...leaves }
    case 'settled':
      return { state: 'settling', since: now, hasOpenForm: track.hasOpenForm }
    case 'gone':
      return { state: 'leaving', since: now, hasOpenForm: track.hasOpenForm }
  }
}

/** Where a row that leaves is drawn: just after the last row drawn above it last time that is still drawn, else first. */
export function placeAfter(drawn: readonly string[], above: readonly string[]): number {
  for (let i = above.length - 1; i >= 0; i--) {
    const at = drawn.indexOf(above[i] ?? '')
    if (at >= 0) return at + 1
  }
  return 0
}

/**
 * The rows to draw: the rows listed now, and each row of the last draw that is no longer listed and still leaves, each
 * where `placeAfter` puts it. Rows that stay keep their order, so a row that leaves never splits a row from the rows
 * that sat under it last time.
 */
export function withLeaving<T>(
  listed: readonly T[],
  last: readonly T[],
  idOf: (row: T) => string,
  isLeaving: (row: T) => boolean,
): T[] {
  const listedIds = new Set(listed.map(idOf))
  const drawn = [...listed]
  last.forEach((row, i) => {
    if (listedIds.has(idOf(row)) || !isLeaving(row)) return
    drawn.splice(placeAfter(drawn.map(idOf), last.slice(0, i).map(idOf)), 0, row)
  })

  return drawn
}

function rest(track: RowTrack | undefined, form: Form, target: RowTarget, now: number): RowTrack | null {
  if (form === 'gone') return null
  const state: RowState = target === 'undoing' ? 'undoing' : form

  return track?.state === state ? track : { state, since: now, hasOpenForm: state === 'open' }
}
