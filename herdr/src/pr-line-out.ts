import type { PrLine } from '../../core/view/pr-line'
import { pressRowId } from '../../core/view/pr-press'
import { isPrLinePress } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import { isButtonOut, isFailedOpen, rowLineOf } from './out'
import type { Out, RowLine } from './out'
import { joinedLine } from './row-status'

/** The presses a look sent that a PR's line on the Status page can show, and the lines they left. */
export type PrPresses = { outs: readonly Out[]; lines: Record<string, RowLine> }

/**
 * `pr` with the look's own presses on it: an open under way or done, a button whose press is out, and why a press did
 * not go through, in place of where the PR stands.
 */
export function prLineOut(pr: PrLine, { outs, lines }: PrPresses): PrLine {
  const lineOf = rowLineOf(outs, lines)
  const { open, key } = pr
  const pressed = (k: StatusKey | null) => {
    const press = k?.press
    if (press === undefined || !isPrLinePress(press)) return { isOut: false, line: null }

    return { isOut: isButtonOut(outs, press), line: lineOf(pressRowId(press)) }
  }
  const opened = pressed(open)
  const moved = pressed(key)
  const result = opened.line?.source.is === 'local' ? opened.line.source.result : null
  const failure =
    [opened.line, moved.line]
      .map(l => (l?.above && !isFailedOpen(l) ? l.above : joinedLine(l)))
      .find(l => l?.tone === 'error' || l?.source?.is === 'unconfirmed') ?? null

  return {
    ...pr,
    ...(opened.isOut && open ? { open: { ...open, isOut: true as const }, opening: 'opening' as const } : {}),
    ...(result?.state === 'done' ? { opening: 'opened' as const } : {}),
    ...(moved.isOut && key ? { key: { ...key, label: key.outLabel ?? key.label, isOut: true as const } } : {}),
    ...(failure ? { state: { text: failure.text, tone: failure.tone === 'error' ? 'error' : 'muted' } } : {}),
  }
}
