import type { Milestone } from '../../types'
import { isOpen, isUnderWay, stems } from '../domain/status-limits'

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
 * The milestones the goal shows, in path order. Done ones come first, in the order they closed. Then the ones under
 * way, and the first queued one, which is next. The other queued ones sit under Later, and the dropped ones follow
 * them. With `isAgentOrder`, as for a plan the agent set, the done ones and the open ones each keep the order of
 * `shown`, so a queued one can sit above one under way.
 */
export function milestonePath(shown: readonly Milestone[], isAgentOrder = false): PathStep[] {
  const closed = shown.filter(m => m.status === 'done')
  const done = isAgentOrder ? closed : closed.sort((x, y) => (x.closedAt ?? x.changedAt) - (y.closedAt ?? y.changedAt))
  const queued = shown.filter(m => m.status === 'queued')
  const next = queued[0]
  const open = isAgentOrder ? shown.filter(isOpen) : [...shown.filter(isUnderWay), ...queued]
  const onPathCount = open.findLastIndex(m => isUnderWay(m) || m === next) + 1
  const onPath = [...done, ...open.slice(0, onPathCount)]
  const lineBelow = (n: number): PathLine =>
    n >= onPath.length - 1 ? null : onPath[n + 1] === next ? 'to-next' : 'continues'
  const placeOf = (m: Milestone): PathPlace => {
    if (m === next) return 'next'
    if (isUnderWay(m)) return 'now'

    return m.status === 'done' || m.status === 'dropped' ? m.status : 'later'
  }
  const afterPath = [...open.slice(onPathCount), ...shown.filter(m => m.status === 'dropped')]

  return [
    ...onPath.map((m, n): PathStep => ({ milestone: m, place: placeOf(m), line: lineBelow(n), startsLater: false })),
    ...afterPath.map((m, n): PathStep => ({
      milestone: m,
      place: placeOf(m),
      line: null,
      startsLater: n === 0 && isOpen(m),
    })),
  ]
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
