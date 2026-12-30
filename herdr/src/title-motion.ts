import { LINE_PT } from '../../core/view/layout'
import { enterDelayMs, titleSwapMs } from '../../core/view/row-motion'
import { FRAME_MS, HEIGHT_SETTLE_MS, springStep } from '../../core/view/springs'
import type { SpringState } from '../../core/view/springs'
import { NEXT_FRAME_MS } from './block-glide'
import type { TitleRest } from './title-cut'

/**
 * How a row's title moves between a short form and a tall form. Between the closed row and the open one, the tall form
 * is the whole title, wrapped, and the short form the closed row's (`shortTitleOf`). Between a settled row's one line
 * and a collapsed row's cut, `tallForm` is the cut and the short form the one line. The title moves in two parts: the
 * lines the short form covers, `low` px tall, and the tall form's lines under them, which fade. `isTaller` says the
 * title moves to its tall form. Its box then grows to the tall height from the start, and the lower lines may fade in
 * from `fadesAt`, once the box is nearly open, which is null until the tall height is measured. A title that shrinks
 * fades its lower lines out from the draw after `since`, and its box shrinks once its row's height stops holding.
 * `isFromRest` says the title rested as the move started. `box` is the title box's spring at `boxAt`, the draw that
 * last set its target, and `boxTo` that target, so a move that turns back counts from where the box really is. At
 * `endsAt`, or once its row rests if that is later, the title draws its resting form alone again.
 */
export type TitleGlide = {
  isTaller: boolean
  tallForm: 'whole' | 'cut'
  low: number
  since: number
  isFromRest: boolean
  fadesAt: number | null
  box: SpringState
  boxAt: number
  boxTo: number
  endsAt: number
}

/**
 * How a title draws in this draw while it moves: its tall form, the height of its short form and whether that is one
 * line, as at the move's start, whether the title moves to its tall form, and the opacity its lower lines go to, from
 * `fadesAt`.
 */
export type TitleMotion = {
  tallForm: TitleGlide['tallForm']
  low: number
  isShortOneLine: boolean
  isTaller: boolean
  lower: 0 | 1
  fadesAt: number
}

const isAbove = (height: number | undefined, low: number): height is number =>
  height !== undefined && height > low + 0.5

const boxNow = (g: TitleGlide, now: number): SpringState => springStep(g.box, g.boxTo, now - g.boxAt)

/**
 * The glide with its box's target set to `to` in this draw, as the look sets it. A growing title's lower lines wait
 * until the box is nearly at the tall height, counted from where the box is now.
 */
function aimed(g: TitleGlide, to: number, now: number): TitleGlide {
  if (to === g.boxTo && (g.fadesAt !== null || !g.isTaller)) return g
  const box = boxNow(g, now)
  const opensAt = isAbove(to, g.low) ? now + enterDelayMs(to, box) : null
  const fadesAt = g.isTaller ? opensAt : g.fadesAt

  return {
    ...g,
    box,
    boxAt: now,
    boxTo: to,
    fadesAt,
    endsAt: Math.max(g.endsAt, now + titleSwapMs(to, box) + FRAME_MS),
  }
}

type Move = { live: TitleGlide | null; tallForm: TitleGlide['tallForm']; low: number; to: number; now: number }

/** A title that grows to its tall form, its box from where it is, else from `from`. */
function growing({ live, tallForm, low, to, now }: Move, from: number): TitleGlide {
  const box = live ? boxNow(live, now) : { x: from, v: 0 }
  const endsAt = now + 2 * FRAME_MS + HEIGHT_SETTLE_MS

  return aimed(
    {
      isTaller: true,
      tallForm,
      low,
      since: now,
      isFromRest: live === null,
      fadesAt: null,
      box,
      boxAt: now,
      boxTo: live?.boxTo ?? from,
      endsAt,
    },
    to,
    now,
  )
}

/** A title that shrinks to its short form from `height`. */
function shrinking({ live, tallForm, low, to, now }: Move, height: number): TitleGlide {
  const box = live ? boxNow(live, now) : { x: height, v: 0 }
  const endsAt = now + HEIGHT_SETTLE_MS + FRAME_MS

  return aimed(
    {
      isTaller: false,
      tallForm,
      low,
      since: now,
      isFromRest: live === null,
      fadesAt: now,
      box,
      boxAt: now,
      boxTo: live?.boxTo ?? height,
      endsAt,
    },
    to,
    now,
  )
}

/**
 * A row's title glide in this draw, from its last glide, what the title glide reads of the row as last drawn, `was`,
 * and now, `is`, the title's measured height, which is its tall form's while the row is open or its title moves, and
 * how many more ms the row's height holds from this draw, while its panel or its settled lines fade. A title whose
 * forms take the same height has no glide. An open that turns a close back grows the box from where it is. A row left
 * while its title still grows from one line grows it on to its closed form, unless lines past that form may show. A glide
 * lasts as long as its row moves (`isRowMoving`), since its lower lines fade with the row's panel.
 */
export function stepTitle(
  last: TitleGlide | null,
  was: TitleRest | null,
  is: TitleRest | null,
  now: number,
  height: number | undefined,
  heldMs: number,
  isRowMoving: boolean,
): TitleGlide | null {
  if (is === null) return null
  const live = last !== null && (now < last.endsAt || isRowMoving) ? last : null
  const rest = is.height
  const to = (is.isOpen || heldMs > 0) && isAbove(height, rest) ? height : rest
  const wasOpen = was?.isOpen ?? false
  const whole: Move = { live, tallForm: 'whole', low: rest, to, now }
  const from = was?.height ?? rest
  if (is.isOpen && !wasOpen) return growing({ ...whole, low: Math.min(from, live?.low ?? from) }, from)
  const cut: Move = { live, tallForm: 'cut', low: LINE_PT, to, now }
  const isStillOneLine = live !== null && live.isTaller && isAbove(rest, live.low)
  const isWholeShown = isAbove(height, rest) && now >= (live?.fadesAt ?? Infinity)
  if (!is.isOpen && wasOpen && isStillOneLine && !isWholeShown) return growing({ ...cut, to: rest }, from)
  if (!is.isOpen && wasOpen) return isAbove(height, rest) ? shrinking(whole, height) : null
  const isLineChange = !is.isOpen && was !== null && was.isOneLine !== is.isOneLine
  if (isLineChange && !is.isOneLine) return isAbove(rest, LINE_PT) ? growing(cut, LINE_PT) : null
  if (isLineChange) return isAbove(height, LINE_PT) ? shrinking(cut, height) : null
  if (!live) return null
  if (live.isTaller && live.fadesAt === null && now !== live.since && !isAbove(height, live.low)) return null

  return aimed(live, to, now)
}

export function titleMotion(g: TitleGlide | null, now: number): TitleMotion | null {
  if (g === null) return null
  const isFirstDraw = g.isFromRest && now === g.since
  const isTallShown = g.isTaller ? !isFirstDraw && g.fadesAt !== null : isFirstDraw

  return {
    tallForm: g.tallForm,
    low: g.low,
    isShortOneLine: !isAbove(g.low, LINE_PT),
    isTaller: g.isTaller,
    lower: isTallShown ? 1 : 0,
    fadesAt: g.fadesAt ?? now,
  }
}

/** The times a title glide changes how it draws, so the look draws again then. */
export function titleTimes(g: TitleGlide | null): number[] {
  if (g === null) return []

  return [g.since + NEXT_FRAME_MS, g.fadesAt ?? 0, g.endsAt]
}
