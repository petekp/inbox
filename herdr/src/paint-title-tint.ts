import type { Color } from 'gpui-kit'
import { closedTitleClock, newRowIn, resultClock, steppedTitleTint } from '../../core/view/arrivals'
import { SUBJECT_MARKS } from '../../core/view/help'
import type { RowBlock } from './blocks'
import { shownResultOf } from './press-line'
import type { PressLine } from './press-line'
import { colorOf, mixInto } from './paint-theme'
import type { Paint } from './paint-theme'

/** The tone a row's tint is in and how strong it is now, or null when the row has none. */
function tintOf(r: RowBlock, p: Paint) {
  const { t } = p
  const clock = r.settled ? closedTitleClock(p.closedSeen, r.id, r.settled.at, p.now) : newRowIn(p.newRows, r.id, p.tab)
  const tone = r.settled ? (r.settled.tint ? colorOf(t, r.settled.tint) : null) : t.ansi4
  const share = steppedTitleTint(clock, p.now)

  return tone && share > 0 ? { tone, share } : null
}

/**
 * A row's title color: the theme's own, or while the row's tint lasts, its tone mixed into it. A new row's tint is the
 * theme's blue, and a closed row's takes the tone of how it closed. GPUI glides no text color, so the tint takes a step
 * at each draw, and the look draws again at each step.
 */
export function titleColorOf(r: RowBlock, p: Paint) {
  const own = r.isDim ? p.t.muted : p.t.foreground
  const tint = tintOf(r, p)

  return tint ? mixInto(tint.tone, own, tint.share) : own
}

/** The color of the done press result `f` on row `id` while its tint lasts, or null when it draws in its own tone. */
export function resultTintOf(id: string, f: PressLine | null, p: Paint): Color | null {
  const share = steppedTitleTint(resultClock(p.closedSeen, id, shownResultOf(f), p.now), p.now)

  return share > 0 ? mixInto(colorOf(p.t, 'done'), p.t.muted, share) : null
}

/** A settled row's label color: its row's tint over the muted color it rests in. */
export function settledLabelTintOf(r: RowBlock, p: Paint): Color | null {
  const tint = tintOf(r, p)

  return tint && mixInto(tint.tone, p.t.muted, tint.share)
}

/**
 * A row's mark color, the same tint over the mark's own color, or null while the row has no tint. The ✓ of a press
 * result takes the result's tint.
 */
export function markTintOf(r: RowBlock, p: Paint) {
  const tint = tintOf(r, p)
  const isResultMark = r.mark?.text === SUBJECT_MARKS.done.mark
  if (!tint) return isResultMark ? resultTintOf(r.id, r.feedback, p) : null
  const own = r.mark === null || r.mark.tone === null ? p.t.muted : colorOf(p.t, r.mark.tone)

  return mixInto(tint.tone, own, tint.share)
}
