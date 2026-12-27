import type { Milestone } from '../../types'
import { stems } from '../domain/status-limits'

/**
 * Where a milestone sits on the goal's path: finished, under way, the one the work takes up next, queued after that
 * with no order claimed, or dropped since the person last looked.
 */
export type PathPlace = 'done' | 'now' | 'next' | 'later' | 'dropped'

/**
 * The path's line below a milestone: `continues` down to the next milestone on the path, `to-next` down to the next
 * milestone, dashed in the space just above it, where the path ends. Null where the path ends or does not reach.
 */
export type PathLine = 'continues' | 'to-next' | null

/** A milestone's place on the path and what its row draws for it. */
export type PathStep = {
  milestone: Milestone
  place: PathPlace
  line: PathLine
  /** Whether the "Later" label and rule draw above it. */
  startsLater: boolean
}

export const LATER_TEXT = 'Later'
/**
 * The milestones the goal shows, in path order. Done ones come in the order they closed. Then the ones under way, in
 * the plan's order. The first queued one in the plan's order is next, and the rest sit under Later. The dropped ones follow them, with
 * no Later label of their own when Later is empty.
 */
export function milestonePath(shown: readonly Milestone[]): PathStep[] {
  const done = shown
    .filter(m => m.status === 'done')
    .sort((x, y) => (x.closedAt ?? x.changedAt) - (y.closedAt ?? y.changedAt))
  const underWay = shown.filter(m => m.status === 'working' || m.status === 'waits-on-other')
  const [next, ...later] = shown.filter(m => m.status === 'queued')
  const dropped = shown.filter(m => m.status === 'dropped')
  const onPath = [...done, ...underWay, ...(next ? [next] : [])]
  const lineBelow = (n: number): PathLine =>
    n >= onPath.length - 1 ? null : onPath[n + 1] === next ? 'to-next' : 'continues'
  const pathSteps = onPath.map((m, n): PathStep => ({
    milestone: m,
    place: m === next ? 'next' : m.status === 'done' ? 'done' : 'now',
    line: lineBelow(n),
    startsLater: false,
  }))
  const afterPath = [...later, ...dropped].map((m, n): PathStep => ({
    milestone: m,
    place: m.status === 'dropped' ? 'dropped' : 'later',
    line: null,
    startsLater: n === 0 && later.length > 0,
  }))

  return [...pathSteps, ...afterPath]
}

/**
 * Whether the head's Now line only names a milestone under way: every content word of it is in that milestone's
 * name or where it stands, so the row already says it.
 */
export function namesOnlyMilestoneUnderWay(nowText: string, milestones: readonly Milestone[]): boolean {
  const said = stems(nowText)

  return (
    said.size > 0 &&
    milestones
      .filter(m => m.status === 'working')
      .some(m => {
        const row = stems(`${m.name} ${m.text}`)
        return [...said].every(w => row.has(w))
      })
  )
}
