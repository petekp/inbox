import { JUMP_OPACITY, StrokeFades, armReturnOf, drawingOf, type StrokeSnap } from '../herdr/tests/stroke-fades'
import type { Painted } from '../herdr/tests/gpui-stand-in'
import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'

/** The opacity a connector drawn at `opacity` shows: none when it is handed no height. */
const seenAt = (n: Painted, opacity: number): number => (n.style.h === 0 ? 0 : opacity)

/**
 * Why a snapped stroke jumps, or null when it does not: a fade it cut short, its own or its block's, or, for an arm,
 * a row it leads to that shows far fainter than the arm comes back at, whether or not that row's fade still runs.
 */
function fadeLeft(snap: StrokeSnap, drawings: StrokeFades): string | null {
  if (snap.isFading) return 'its own fade still runs'
  const block = drawings.of(drawingOf(snap.node))
  if (!block || Math.abs(snap.to - block.shown) <= JUMP_OPACITY) return null
  if (block.isFading) return `its block's fade, which shows ${block.shown.toFixed(2)}, still runs`
  const row = armReturnOf(snap, drawings)

  return row === null ? null : `the row it leads to shows ${row.toFixed(2)}`
}

/**
 * The `connector-jump` rule, on the draws the look makes: no connector's opacity drops or rises by more than
 * `JUMP_OPACITY` in a draw that gives it no transition while a fade still runs, either its own last fade, or its
 * block's, when the connector lands that far from what the block shows. An arm also fails when it comes back that far
 * above what its row shows. A connector handed no height shows nothing.
 */
export function strokeJumpFailures(run: HerdrRun): Failure[] {
  const out: Failure[] = []
  const strokes = new StrokeFades()
  const drawings = new StrokeFades(/^drawing /)
  let last = run.draws[0]?.at ?? 0
  for (const d of run.draws) {
    strokes.step(d.at - last)
    drawings.step(d.at - last)
    last = d.at
    drawings.declare(d.root)
    for (const snap of strokes.declare(d.root)) {
      const { node, was } = snap
      const from = seenAt(was, snap.from)
      const to = seenAt(node, snap.to)
      if (Math.abs(to - from) <= JUMP_OPACITY) continue
      const left = fadeLeft(snap, drawings)
      if (left === null) continue
      out.push({
        look: 'herdr',
        rule: 'connector-jump',
        at: d.at,
        after: d.after,
        detail: `${node.id} goes from ${from.toFixed(2)} to ${to.toFixed(2)} in one draw with no transition, while ${left}`,
        seen: { id: node.id, from, to },
      })
    }
  }

  return out
}
