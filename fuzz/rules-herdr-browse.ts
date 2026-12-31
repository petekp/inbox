import { FOLD_QUIET_MS } from '../core/view/timing'
import type { framesOf } from '../herdr/tests/frames'
import type { Block, RowBlock } from '../herdr/src/blocks'
import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'

type Shown = ReturnType<typeof framesOf>['shown']

/** How long rows may still move after what moved them: a hold, a height spring and the fades around them. */
const MOVE_ENDS_MS = 1500

const STILL_PX = 0.5

const rowsOf = (blocks: Block[]): RowBlock[] => blocks.filter(b => b.kind === 'row')

/** What a row says of its press: its result, its status and whether it is settled. */
const wordsOf = (r: RowBlock): string => JSON.stringify([r.settled?.label, r.feedback?.text, r.heldLine?.text])

/** The times a drawn row changed what it says of its press, as when its message arrives or is refused. */
function pressNewsAt(run: HerdrRun): number[] {
  return run.draws.flatMap((d, i) => {
    const before = new Map(rowsOf(run.draws[i - 1]?.blocks ?? []).map(r => [r.id, wordsOf(r)]))
    const hasNews = rowsOf(d.blocks).some(r => before.has(r.id) && before.get(r.id) !== wordsOf(r))
    return hasNews ? [d.at] : []
  })
}

/** The top of each block in each frame, by the frame's time. */
function topsOf(shown: Shown): Map<number, Map<string, number>> {
  const frames = new Map<number, Map<string, number>>()
  for (const s of shown) {
    if (s.share <= 0) continue
    const tops = frames.get(s.at) ?? new Map<string, number>()
    tops.set(s.block, Math.min(tops.get(s.block) ?? Infinity, s.top))
    frames.set(s.at, tops)
  }
  return frames
}

/**
 * The `moves-in-use` rule: while the person keeps using the list, no row they can press moves, apart from the moves of
 * their own presses, of the agent and of a read. A row that came due before they began may still leave.
 */
export function movesInUseFailures(run: HerdrRun, shown: Shown, at: (t: number) => Omit<Failure, 'rule' | 'detail'>) {
  if (run.browsed.length === 0) return []
  const causes = [
    ...run.inputAt,
    ...run.agentAt,
    ...run.pageAt,
    ...run.fetchedAt.keys(),
    ...run.presses.map(p => p.at),
    ...run.browsed.map(b => b.from),
    ...pressNewsAt(run),
  ]
  const isInUse = (t: number) => run.browsed.some(b => t > b.from && t < b.to)
  const isMoveOver = (t: number) => !causes.some(c => c <= t && t - c < MOVE_ENDS_MS + FOLD_QUIET_MS)
  const frames = [...topsOf(shown)].sort(([a], [b]) => a - b)

  return frames.flatMap(([t, tops], i): Failure[] => {
    const before = frames[i - 1]?.[1]
    if (!before || !isInUse(t) || !isMoveOver(t)) return []
    const open = rowsOf(run.draws.findLast(d => d.at <= t)?.blocks ?? []).filter(r => r.settled === null)
    return open.flatMap(({ id }): Failure[] => {
      const by = (tops.get(id) ?? NaN) - (before.get(id) ?? NaN)
      if (!(Math.abs(by) > STILL_PX)) return []
      return [
        { ...at(t), rule: 'moves-in-use', detail: `${id} moved ${by.toFixed(1)} px while the person used the list` },
      ]
    })
  })
}
