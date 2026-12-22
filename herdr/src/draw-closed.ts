import type { FoldKind } from '../../types'
import type { ClosedLineView } from '../../core/view/closed-line'
import { shortAgo } from '../../core/view/rows'
import { closedShown, closedTotal, earlierLabel, earlierPresses, foldLabel } from '../../core/view/closed-fold'
import type { ResultMark } from '../../core/view/rows'
import { button, sessionButtons } from './blocks'
import type { Block, Does, Mark, RowBlock } from './blocks'
import type { LookUi } from './draw'

const markOf = (m: ResultMark): Mark => ({ text: m.text, tone: m.tone ?? 'muted', isRunning: m.isRunning })

function closedBlock(d: ClosedLineView, now: number, depth: number): RowBlock {
  const { action, sessionKey } = d
  const closedDoes: Does = action ? { is: 'press', press: action.press, effects: [], kind: null } : { is: 'nothing' }

  return {
    kind: 'row',
    id: `closed ${d.id}`,
    depth,
    mark: markOf(d.mark),
    title: d.title,
    age: shortAgo(now - d.at),
    feedback: { text: d.outcome, tone: d.isFailed ? 'error' : 'muted', source: null },
    settled: null,
    isDim: true,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: [
      ...sessionButtons(`closed ${d.id}`, sessionKey),
      ...(action ? [button(`closed ${d.id} 0`, action.label, 'quiet', closedDoes)] : []),
    ],
    field: null,
  }
}

/**
 * A Closed fold's blocks: its "N closed" fold and, while open, its lines and "Show N earlier". `settled` names the
 * lines the look still draws in place.
 */
export function closedFoldBlocks(
  kind: FoldKind,
  closed: ClosedLineView[],
  settled: ReadonlySet<string>,
  ui: Pick<LookUi, 'unfolded' | 'closedAll'>,
  now: number,
): Block[] {
  const total = closedTotal(closed, settled)
  if (total === 0) return []
  const isOpen = ui.unfolded.includes(kind)
  const isAtEdge = kind === 'pr'
  const fold: Block = {
    kind: 'fold',
    id: `fold ${kind}`,
    depth: 0,
    text: foldLabel(total),
    total,
    isAtEdge,
    isOpen,
    change: { closedFold: kind },
  }
  if (!isOpen) return [fold]
  const shown = closedShown(closed, settled, earlierPresses(ui.closedAll, kind))
  const earlier = earlierLabel(total, shown.length)
  // A line's mark starts under the fold's label, so the lines under a fold at the edge take no extra depth.
  const depth = isAtEdge ? 0 : 1

  return [
    fold,
    ...shown.map(d => closedBlock(d, now, depth)),
    ...(earlier
      ? [{ kind: 'more', id: `earlier ${kind}`, depth, text: earlier, change: { earlier: kind } } as const]
      : []),
  ]
}
