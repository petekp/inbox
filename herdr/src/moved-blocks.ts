import type { Block } from './blocks'
import type { Tracks } from './tracks'

/**
 * The positions in `at` of a run of values that increase, not necessarily next to each other, whose `weights` add up
 * to the most: the blocks that keep their order among those drawn before. Of runs that weigh the same, it takes the one
 * that ends in later blocks, so of two blocks that swap places, the one that goes down keeps its place.
 */
function heaviestRun(at: number[], weights: number[]): Set<number> {
  const best: number[] = []
  const before: number[] = []
  at.forEach((value, i) => {
    best[i] = weights[i] ?? 0
    before[i] = -1
    for (let j = 0; j < i; j++) {
      const through = (best[j] ?? 0) + (weights[i] ?? 0)
      if ((at[j] ?? 0) < value && through >= (best[i] ?? 0)) {
        best[i] = through
        before[i] = j
      }
    }
  })
  const run = new Set<number>()
  const last = best.reduce((top, w, i) => (w >= (best[top] ?? -1) ? i : top), -1)
  for (let i = last; i >= 0; i = before[i] ?? -1) run.add(i)

  return run
}

/**
 * The ids of the blocks drawn before and still listed that change place: the fewest whose removal leaves the rest in
 * the order they were drawn in. A block that only moves because a block above it came or went keeps its order, so it
 * is not one of them. A block that was leaving and comes back counts too, so its copy goes on leaving where it was and
 * it enters at its new place. Of two ways to restore the order, the one that moves blocks that were leaving goes
 * first, since their copies only go on leaving, where a block that stays would fade out and back in.
 */
export function movedOf(blocks: Block[], was: Tracks): Set<string> {
  const drawnAt = new Map(was.order.map((id, i) => [id, i]))
  const kept = blocks.filter(b => was.rows.get(b.id) !== undefined)
  const at = kept.map(b => drawnAt.get(b.id) ?? 0)
  if (at.every((x, i) => i === 0 || (at[i - 1] ?? 0) < x)) return new Set()
  const weights = kept.map(b => (was.rows.get(b.id)?.track.state === 'leaving' ? 1 : kept.length + 1))
  const stays = heaviestRun(at, weights)

  return new Set(kept.filter((_, i) => !stays.has(i)).map(b => b.id))
}
