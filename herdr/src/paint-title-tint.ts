import type { Color } from 'gpui-kit'
import { closedMarkClock, newRowIn, resultClock, stepClock, steppedTitleTint } from '../../core/view/arrivals'
import { SUBJECT_MARKS } from '../../core/view/help'
import type { RowBlock, StatusLine } from './blocks'
import { shownResultOf } from './press-line'
import type { PressLine } from './press-line'
import { colorOf, mixInto } from './paint-theme'
import type { Paint } from './paint-theme'

type RowTint = { tone: Color; share: number }

/** A new row's tint, in the theme's blue, or null once it has gone or for a row not new. */
function newRowTint(r: RowBlock, p: Paint): RowTint | null {
  const share = steppedTitleTint(newRowIn(p.newRows, r.id, p.tab), p.now)

  return share > 0 ? { tone: p.t.ansi4, share } : null
}

/** A settled row's mark tint, in the tone of how the row closed, or null once it has gone or for a row that takes none. */
function settledMarkTint({ id, settled }: RowBlock, p: Paint): RowTint | null {
  if (!settled?.markTint) return null
  const share = steppedTitleTint(closedMarkClock(p.closedSeen, id, settled.at, p.now), p.now)

  return share > 0 ? { tone: colorOf(p.t, settled.markTint), share } : null
}

/**
 * A row's title color: the theme's own, or while a new row's tint lasts, the theme's blue mixed into it. GPUI glides no
 * text color, so the tint takes a step at each draw, and the look draws again at each step. A row that settles while it is
 * new keeps the tint's clock, so its title does not change color as it folds.
 */
export const titleColorOf = (r: RowBlock, p: Paint): Color => newRowColor(r, r.isDim ? p.t.muted : p.t.foreground, p)

/** The color of what waits in a project, after its name: muted, with a new row's tint as its title takes it. */
export const leadWordsColorOf = (r: RowBlock, p: Paint): Color => newRowColor(r, p.t.muted, p)

function newRowColor(r: RowBlock, own: Color, p: Paint): Color {
  const tint = newRowTint(r, p)

  return tint ? mixInto(tint.tone, own, tint.share) : own
}

/** The color of a step's name while the tint of a change made with the person away lasts, or null when it draws in its own. */
export function stepTintOf({ id, changedAwayAt = null }: StatusLine, p: Paint): Color | null {
  const share = steppedTitleTint(stepClock(p.closedSeen, { id, changedAwayAt }), p.now)

  return share > 0 ? mixInto(p.t.ansi4, p.t.foreground, share) : null
}

/** The color of the done press result `f` on row `id` while its tint lasts, or null when it draws in its own tone. */
export function resultTintOf(id: string, f: PressLine | null, p: Paint): Color | null {
  const share = steppedTitleTint(resultClock(p.closedSeen, id, shownResultOf(f), p.now), p.now)

  return share > 0 ? mixInto(colorOf(p.t, 'done'), p.t.muted, share) : null
}

/**
 * A row's mark color, the same tint over the mark's own color, or null while the row has no tint. The ✓ of a press
 * result takes the result's tint.
 */
export function markTintOf(r: RowBlock, p: Paint) {
  const tint = r.settled ? settledMarkTint(r, p) : newRowTint(r, p)
  const isResultMark = r.mark?.text === SUBJECT_MARKS.done.mark
  if (!tint) return isResultMark ? resultTintOf(r.id, r.feedback, p) : null
  const own = r.mark === null || r.mark.tone === null ? p.t.muted : colorOf(p.t, r.mark.tone)

  return mixInto(tint.tone, own, tint.share)
}
