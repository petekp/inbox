import {
  closedMarkClock,
  newRowIn,
  newRowShare,
  resultClock,
  stepClock,
  steppedTitleTint,
  TITLE_TINT,
  type NewRow,
} from '../../core/view/arrivals'
import type { Feedback } from '../../core/view/feedback'
import { fadedOver } from '../../core/view/tones'
import { closedMarkTone, type SettledState } from '../../core/view/rows'
import { newRowsOf } from '../../core/view/ui-controller-tabs'
import type { PaneBase } from './pane-context'

type TintArgs = Pick<PaneBase, 'look' | 'pal' | 'now' | 'ui'>

/**
 * The color a title or a mark takes while its tint lasts, or undefined for its own. The terminal steps from the tint back to
 * its own color, `rest`. Desktop holds the tint, then drops it, because a redraw loop there blocks clicks.
 */
function tintColor({ look, pal, now }: TintArgs, tone: string, rest: string | undefined, clock: NewRow | undefined) {
  const share = look === 'terminal' ? steppedTitleTint(clock, now) : newRowShare(clock, now) > 0 ? TITLE_TINT : 0
  if (share === 0) return undefined

  return pal.under && rest ? fadedOver(tone, rest, share) : tone
}

/**
 * A new row's color in the key color, or undefined once the tint has gone or for a row not new. It fades to `rest`, the
 * color of what it tints: the title's by default, or the mark's.
 */
export function newTitleTint(args: TintArgs & Pick<PaneBase, 'shownTab'>) {
  return (id: string, rest = args.pal.text) =>
    tintColor(args, args.pal.key, rest, newRowIn(newRowsOf(args.ui), id, args.shownTab))
}

/** The key color for the name of a step that changed while the person was away, or undefined once the tint has gone. */
export function stepNameTint(args: TintArgs) {
  const seen = new Map(Object.entries(args.ui.closedSeen))

  return (step: Parameters<typeof stepClock>[1]) => tintColor(args, args.pal.key, args.pal.text, stepClock(seen, step))
}

/** A closed row's mark color in the tone of how it closed, or undefined once the tint has gone. */
export function closedMarkTint(args: TintArgs) {
  const { pal, now } = args

  return (id: string, state: SettledState) => {
    const tone = closedMarkTone(state)
    if (tone === 'muted') return undefined

    return tintColor(
      args,
      pal.mark[tone],
      pal.muted,
      closedMarkClock(new Map(Object.entries(args.ui.closedSeen)), id, state.at, now),
    )
  }
}

/** A done press result's ✓ and text color, or undefined once the tint has gone or for any other result. */
export function doneResultTint(args: TintArgs) {
  const { pal, now } = args
  const seen = new Map(Object.entries(args.ui.closedSeen))

  return (id: string, f: Feedback | null) => tintColor(args, pal.mark.done, pal.muted, resultClock(seen, id, f, now))
}
