import type { Item, SessionStatus } from '../../types'
import { workSeenAt } from '../domain/status-children'
import { SUBJECT_MARKS } from './help'
import type { MilestoneRow } from './status-goal-page'
import type { StatusRow } from './status-page'
import { childRow, finishedLine, partRows } from './status-page-parts'
import type { ClosedWork, ListContext } from './status-page-parts'
import { subjectInPlaceOf, widerName } from './status-repeats'

export const FINISHED_ID = 'finished-work'
export const MORE_OPEN_ID = 'more-open-work'
export type WorkFoldId = typeof FINISHED_ID | typeof MORE_OPEN_ID

/** Whether a milestone is done or dropped, so it draws in the fold of finished work and not on the goal's path. */
export const isFinishedMilestone = (m: Pick<MilestoneRow, 'place'>): boolean =>
  m.place === 'done' || m.place === 'dropped'

/** "3 done", "2 dropped" or "3 done, 1 dropped". */
function finishedText(counted: StatusRow[]): string {
  const dropped = counted.filter(r => r.kind === 'subject' && r.mark === SUBJECT_MARKS.dropped.mark).length
  const done = counted.length - dropped

  return [...(done > 0 ? [`${done} done`] : []), ...(dropped > 0 ? [`${dropped} dropped`] : [])].join(', ')
}

/**
 * `rows` behind the line `id` names, which counts those at its own depth, not the ones nested under them. A fold that
 * would hide one row gives that row instead.
 */
export function workFold(id: WorkFoldId, rows: StatusRow[]): StatusRow[] {
  const counted = rows.filter(r => r.depth === 0)
  if (counted.length < 2) return rows
  const text = id === FINISHED_ID ? finishedText(counted) : `${counted.length} more open`

  return [{ kind: 'work-fold', id, depth: 0, text, rows }]
}

/**
 * The fold of what a goal finished: its finished milestones, then the finished work under any milestone or none that the
 * person has not seen, each newest first. A finished subject named like its milestone shares the milestone's row.
 */
export function finishedFold(args: {
  o: SessionStatus
  items: readonly Item[]
  milestones: readonly MilestoneRow[]
  /** Newest first. */
  work: readonly ClosedWork[]
  ctx: ListContext
}): StatusRow[] {
  const { o, items, milestones, work, ctx } = args
  const saved = milestones.flatMap(row => {
    const milestone = o.milestones.find(m => m.id === row.id)
    return milestone ? [{ row, milestone }] : []
  })
  const newestFirst = saved.sort(
    (x, y) => (y.milestone.closedAt ?? y.milestone.changedAt) - (x.milestone.closedAt ?? x.milestone.changedAt),
  )
  const sharing = new Set<string>()
  const milestoneRows = newestFirst.flatMap(({ row, milestone }): StatusRow[] => {
    const alike = subjectInPlaceOf(o, milestone, items)
    const isAlikeUnseen = work.some(w => w.kind === 'subject' && w.subject.id === alike?.id)
    if (alike && isAlikeUnseen) {
      sharing.add(alike.id)
      return partRows([alike], ctx, 0).map(r =>
        r.kind === 'subject' && r.id === alike.id
          ? { ...r, id: milestone.id, name: widerName(milestone.name, r.name), standsFor: alike.id }
          : r,
      )
    }
    const seenAt = workSeenAt(o, milestone.id)
    const isSeen = seenAt !== null && milestone.changedAt <= seenAt
    return [
      {
        kind: 'subject',
        id: row.id,
        depth: 0,
        mark: row.mark,
        tone: row.tone,
        isRunning: false,
        name: row.name,
        text: isSeen ? null : row.text,
        stall: null,
        merged: null,
        was: isSeen ? null : row.was,
        hasChildren: false,
        foldCount: 0,
        standsFor: null,
        ask: null,
      },
    ]
  })
  const workRows = work.flatMap((w): StatusRow[] =>
    w.kind === 'delegate'
      ? [childRow(w.child, null, 0, finishedLine(w.child, ctx.now))]
      : sharing.has(w.subject.id)
        ? []
        : partRows([w.subject], ctx, 0),
  )

  return workFold(FINISHED_ID, [...milestoneRows, ...workRows])
}
