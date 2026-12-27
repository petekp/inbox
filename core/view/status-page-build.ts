import type { Item, Ledger, Subject } from '../../types'
import { workSeenAt } from '../domain/status-children'
import { goalBar } from './goal-bar'
import { SUBJECT_MARKS } from './help'
import { metMilestonesLine } from './status-goal-page'
import type { GoalBlock, MilestoneRow } from './status-goal-page'
import { childRow, finishedLine, namedFolds, partRows } from './status-page-parts'
import type { ListContext, OpenSplit, PartSplit } from './status-page-parts'
import { linkRows } from './status-links'
import { milestoneAsSubject, subjectInPlaceOf } from './status-repeats'
import type { StatusRow } from './status-page'

/** A part's open work `depth` steps in: its rows, then "○ N more" for what it folds, or the one row that would hide. */
function openWorkRows(prefix: string, { open, foldedOpen }: OpenSplit, ctx: ListContext, depth: number): StatusRow[] {
  const rows = partRows(open, ctx, depth)
  if (foldedOpen.length < 2) return [...rows, ...partRows(foldedOpen, ctx, depth)]

  return [
    ...rows,
    {
      kind: 'fold',
      id: `${prefix}open`,
      depth,
      ...SUBJECT_MARKS.queued,
      text: `${foldedOpen.length} more`,
      workIds: [],
    },
  ]
}

/** A part's closed work the person has not seen, `depth` steps in: its newest as rows, then the line that names the rest. */
function closedWorkRows(prefix: string, p: PartSplit, ctx: ListContext, depth: number): StatusRow[] {
  const rows = p.closed.flatMap(w =>
    w.kind === 'subject'
      ? partRows([w.subject], ctx, depth)
      : [childRow(w.child, null, depth, finishedLine(w.child, ctx.now))],
  )

  return [...rows, ...namedFolds(prefix, p.named, depth)]
}

/** A part's rows `depth` steps in: its open work, its folded open work as one count, then its unseen closed work. */
export function partWithFolds(prefix: string, p: PartSplit, ctx: ListContext, depth: number): StatusRow[] {
  return [...openWorkRows(prefix, p, ctx, depth), ...closedWorkRows(prefix, p, ctx, depth)]
}

/** An open milestone with the open work that serves it, and the running work of it that no open subject holds. */
type OpenMilestone = { milestone: MilestoneRow; work: OpenSplit; loose: StatusRow[] }

/** The goal with its open milestones and their work, a subject named alike in its milestone's place, and the bar, which counts finished milestones too. */
export function buildGoalWithRows(args: {
  o: Ledger['overview']
  items: readonly Item[]
  g: GoalBlock
  openMilestones: OpenMilestone[]
  /** Whether finished work of the goal is unseen, which keeps a met goal's milestones out of one line of names. */
  hasUnseenWork: boolean
  ctx: ListContext
}): GoalBlock {
  const { o, items, g, openMilestones, hasUnseenWork, ctx } = args
  const savedOf = (m: MilestoneRow) => o?.milestones.find(x => x.id === m.id)
  const isSeen = (m: MilestoneRow) => {
    const seenAt = o ? workSeenAt(o, m.id) : null
    return seenAt !== null && (savedOf(m)?.changedAt ?? Infinity) <= seenAt
  }

  const withRows = ({ milestone: m, work, loose }: OpenMilestone): MilestoneRow => {
    const saved = savedOf(m)
    const workRows = (w: OpenSplit) => openWorkRows(`${m.id}-`, w, ctx, 1)
    /** The links `m` itself names, without those a row in `drawn` already opens. */
    const ownLinks = (drawn: StatusRow[]) =>
      linkRows(m.id, saved ? ctx.milestoneLinksOf(saved) : [], 1, null).filter(
        link => !drawn.some(r => r.kind === 'link' && r.to.id === link.to.id),
      )
    const hasOwnAsk = m.rows.length > 0
    const inPlace = o && saved && loose.length === 0 && !hasOwnAsk ? subjectInPlaceOf(o, saved, items) : null
    if (inPlace) {
      const isOther = (x: Subject) => x.id !== inPlace.id
      const rest: OpenSplit = { open: work.open.filter(isOther), foldedOpen: work.foldedOpen.filter(isOther) }
      const subjectRows = partRows([inPlace], ctx, 0)
      const restRows = workRows(rest)
      return milestoneAsSubject(
        m,
        subjectRows,
        [...ownLinks([...subjectRows, ...restRows]), ...restRows],
        rest.open.length + rest.foldedOpen.length,
        o?.subjects.filter(x => x.into === null && isOther(x) && o.serves[x.id] === m.id),
      )
    }
    const drawn = workRows(work)
    const rows = [...m.rows, ...ownLinks(drawn), ...loose, ...drawn]
    const workCount = work.open.length + work.foldedOpen.length + loose.length
    return { ...m, rows, foldCount: rows.length === 0 ? 0 : workCount }
  }
  const milestones = openMilestones.map(withRows)
  const isAllSeen = g.isMet && !hasUnseenWork && g.milestones.every(isSeen)

  return {
    ...g,
    milestonesLine: isAllSeen ? metMilestonesLine(g.milestones) : null,
    bar: goalBar(
      g.milestones.map(m => milestones.find(x => x.id === m.id) ?? m),
      g.isMet,
    ),
    milestones,
  }
}
