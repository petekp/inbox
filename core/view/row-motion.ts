import { easeOut } from './easing'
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

/**
 * How long the content of a space that opens to `height` px, from none at rest or from `from`, waits before it fades
 * in, in ms: until the space stays within `slackPx` of open, half of `SLIDE_PX` by default, so the edge of a space
 * still opening never cuts the letters of content that slides down into it. A space that slides with its content gains
 * nothing from the slide, so its slack is the space under its content. A space that was shutting keeps shutting for a
 * moment before it turns, so the wait follows its speed as well as its height. A tall space comes the last few px
 * slowly, so the wait is at most what lets the fade end as the height spring comes to rest.
 */
export function enterDelayMs(height: number, from: SpringState = { x: 0, v: 0 }, slackPx = SLIDE_PX / 2): number {
  const at = springFrames(from, height).findLastIndex(x => height - x > slackPx) + 1

  return Math.min(at * FRAME_MS, HEIGHT_SETTLE_MS - ENTER_FADE_MS)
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
const LEAVE_FAINT_MS = leaveFaintMs(1)

/**
 * One step of a fade: to `to` opacity over `ms` ms, after the step before it, eased in if `isEasedIn`, else eased
 * out. A step with a `name` is the fade of that name.
 */
export type FadeStep = { to: number; ms: number; isEasedIn?: true; name?: typeof TURN_BACK_FADE }

/** How long a space that opens to `height` px from `from` takes to come to rest, in ms. */
const spaceRestMs = (height: number, from: SpringState): number => (springFrames(from, height).length - 1) * FRAME_MS

/**
 * How a row's panel fades back in when the row opens again while it closes: in one fade from the `opacity` it shows, which
 * starts at once and never holds. While its space, opening to `height` px from `from`, is short of open, the fade ends
 * as the space comes to rest, and lasts at least `ENTER_FADE_MS`. A panel that shows under `CUT_OPACITY` then eases in,
 * so it stays faint while the growing edge cuts its lowest lines for as much of that time as the curve allows. A panel in
 * a space already open fades to full over `ENTER_FADE_MS`.
 */
export function turnBackFades(height: number, from: SpringState, opacity: number): FadeStep[] {
  if (enterDelayMs(height, from) === 0) return [{ to: 1, ms: ENTER_FADE_MS }]
  const ms = Math.max(ENTER_FADE_MS, spaceRestMs(height, from))

  return [opacity < CUT_OPACITY ? { to: 1, ms, isEasedIn: true, name: TURN_BACK_FADE } : { to: 1, ms }]
}

/**
 * How content that shows faint while its space grows fades in, as a line a press brings: steps that start at once, from
 * the opacity it shows. While its space is already open, it fades in over `ENTER_FADE_MS`. While the space, opening to
 * `height` px from `from`, is short, it first fades to `FAINT_OPACITY`, as fast as an opening panel's fade passes it,
 * and holds there until the space stays within `slackPx` of open (`enterDelayMs`), at most the space under its last
 * line. The edge of the space cuts its lines only while they are that faint. It then fades to full over
 * `ENTER_FADE_MS`, as an opening panel does. A space whose move restarts gets new steps from where it restarts.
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
 * comes to rest. The title then fades to its open form (`titleFades`) in a space that no longer moves, so no edge
 * cuts a line of it.
 */
export const titleSwapMs = spaceRestMs

/** One form's fade while a title changes form: `delayMs` after the change starts, over `ms`. */
export type TitleFade = { delayMs: number; ms: number }

/**
 * How a row's title fades from one form to the other, its closed form and its open form, which wrap at different
 * places. The form it takes fades in over the whole fade, and the form it leaves fades out over the second half, so
 * the words the two forms share in the same place never dim, and only where they wrap differently do both show, faint.
 * An opening title fades over `ENTER_FADE_MS`, as its panel fades in, and a closing one over `LEAVE_FADE_MS`, as its
 * panel fades out while its space holds. So the title's extra lines come and go with the panel under them.
 */
export function titleFades(isOpening: boolean): { taken: TitleFade; left: TitleFade } {
  const ms = isOpening ? ENTER_FADE_MS : LEAVE_FADE_MS

  return { taken: { delayMs: 0, ms }, left: { delayMs: ms / 2, ms: ms / 2 } }
}

/** The vertical offset of content at `opacity`: none when shown, `SLIDE_PX` above its place when faded out. */
export const slideOffset = (opacity: number): number => -SLIDE_PX * (1 - Math.min(1, Math.max(0, opacity)))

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
