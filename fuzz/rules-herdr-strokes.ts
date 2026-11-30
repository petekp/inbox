import { StrokeFades, type StrokeSnap } from '../herdr/tests/stroke-fades'
import type { Painted } from '../herdr/tests/gpui-stand-in'
import type { Failure } from './failure'
import type { HerdrRun } from './look-herdr'

/** The change of a connector's opacity in one draw that a person sees as a jump. */
const JUMP_OPACITY = 0.3

/** The id of the content of the block a node is drawn in, which fades as the block enters or leaves. */
function drawingOf(n: Painted): string {
  for (let up: Painted | null = n; up; up = up.parent) if (up.id?.startsWith('box ')) return `drawing ${up.id.slice(4)}`
  return ''
}

/** The opacity a connector drawn at `opacity` shows: none when it is handed no height. */
const seenAt = (n: Painted, opacity: number): number => (n.style.h === 0 ? 0 : opacity)

/** The fade a snapped stroke cut short or left behind, or null when none was still running. */
function fadeLeft({ node, to, isFading }: StrokeSnap, drawings: StrokeFades): string | null {
  if (isFading) return 'its own fade'
  const block = drawings.of(drawingOf(node))
  if (!block?.isFading || Math.abs(to - block.shown) <= JUMP_OPACITY) return null

  return `its block's fade, which shows ${block.shown.toFixed(2)},`
}

/**
 * The `connector-jump` rule, on the draws the look makes: no connector's opacity drops or rises by more than
 * `JUMP_OPACITY` in a draw that gives it no transition while a fade still runs, either its own last fade, or its
 * block's, when the connector lands that far from what the block shows. A connector handed no height shows nothing.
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
        detail: `${node.id} goes from ${from.toFixed(2)} to ${to.toFixed(2)} in one draw with no transition, while ${left} still runs`,
        seen: { id: node.id, from, to },
      })
    }
  }

  return out
}
