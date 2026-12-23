import type { Item, Ledger, Subject } from '../../types'
import { workSeenAt } from '../domain/status-children'
import { isOpen } from '../domain/status-limits'
import { goalBar } from './goal-bar'
import { SUBJECT_MARKS } from './help'
import { metMilestonesLine } from './status-goal-page'
import type { GoalParts, MilestoneRow } from './status-goal-page'
import { childRow, countsByMark, finishedLine, isCounted, namedFolds, partRows } from './status-page-parts'
import type { ListContext, LooseChild, PartSplit } from './status-page-parts'
import { linkRows } from './status-links'
import { doneRepeatOf, milestoneAsSubject, subjectInPlaceOf } from './status-repeats'
import type { StatusRow } from './status-page'

/** A part's "○ N more" `depth` steps in, for its folded open work. */
function openFoldRows(prefix: string, foldedOpen: Subject[], ctx: ListContext, depth: number): StatusRow[] {
  if (foldedOpen.length === 0) return []
  if (foldedOpen.length === 1) return partRows(foldedOpen, ctx, depth)

  return [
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
  return [
    ...partRows(p.open, ctx, depth),
    ...openFoldRows(prefix, p.foldedOpen, ctx, depth),
    ...closedWorkRows(prefix, p, ctx, depth),
  ]
}

/** The rows of Other work: its open work, its folded open work as a count and a counts fold, then its unseen closed work. */
export function buildOtherRows(args: {
  other: PartSplit
  looseRows: StatusRow[]
  ctx: ListContext
  isUnneeded: (x: Subject) => boolean
  pageOrder: (x: Subject, y: Subject) => number
}): StatusRow[] {
  const { other, looseRows, ctx, isUnneeded, pageOrder } = args
  const counted = other.foldedOpen.filter(x => isUnneeded(x) && isCounted(x))
  const counts = countsByMark(counted)
  const neededFolded = other.foldedOpen.filter(x => !isUnneeded(x))

  return [
    ...looseRows,
    ...partRows(other.open, ctx, 0),
    ...openFoldRows('other-', neededFolded, ctx, 0),
    ...(counts.length === 0
      ? []
      : [
          {
            kind: 'counts' as const,
            id: 'other-counts',
            depth: 0,
            counts,
            rows: partRows([...counted].sort(pageOrder), ctx, 1),
          },
        ]),
    ...closedWorkRows('other-', other, ctx, 0),
  ]
}

/** A repeat's row drawn without its name: where it stands takes the name's place. */
const withoutRepeatedNames = (rows: StatusRow[], isRepeat: (id: string) => boolean): StatusRow[] =>
  rows.map(r => (r.kind === 'subject' && isRepeat(r.id) && r.text ? { ...r, name: r.text, text: null } : r))

/** Attaches each milestone's linked rows, draws a subject named alike in its milestone's place, and names a met goal's milestones in one line. */
export function buildGoalWithRows(args: {
  o: Ledger['overview']
  items: readonly Item[]
  g: GoalParts['goal']
  underMilestones: PartSplit[]
  loose: LooseChild[]
  looseRows: (milestoneId: string | null, depth: number) => StatusRow[]
  isNew: (x: Subject) => boolean
  ctx: ListContext
}) {
  const { o, items, g, underMilestones, loose, looseRows, isNew, ctx } = args
  if (!g) return null

  const looseCount = (m: MilestoneRow) => loose.filter(l => l.milestoneId === m.id).length
  const workCount = (p: PartSplit) => p.open.length + p.closed.length + p.named.length + p.foldedOpen.length
  const milestoneOf = (m: MilestoneRow) => o?.milestones.find(x => x.id === m.id)
  /** Whether the person has seen `m` done and it has no work left to show. */
  const isSeenDone = (m: MilestoneRow, p: PartSplit) => {
    const hasNoWorkLeft = workCount(p) + looseCount(m) === 0
    const seenAt = o ? workSeenAt(o, m.id) : null
    const isSeen = seenAt !== null && (milestoneOf(m)?.changedAt ?? Infinity) <= seenAt

    return m.place === 'done' && isSeen && hasNoWorkLeft
  }

  const withRows = (m: MilestoneRow, p: PartSplit): MilestoneRow => {
    const milestone = milestoneOf(m)
    const isRepeat = o && milestone ? doneRepeatOf(o, milestone) : () => false
    const isRepeatId = (id: string) => o?.subjects.some(x => x.id === id && isRepeat(x)) ?? false
    const workRows = (q: PartSplit) => withoutRepeatedNames(partWithFolds(`${m.id}-`, q, ctx, 1), isRepeatId)
    /** The links `m` itself names, without those a row in `drawn` already opens. */
    const ownLinks = (drawn: StatusRow[]) =>
      linkRows(m.id, milestone ? ctx.milestoneLinksOf(milestone) : [], 1, null).filter(
        link => !drawn.some(r => r.kind === 'link' && r.to.id === link.to.id),
      )
    const hasOwnAsk = m.rows.length > 0
    const canStandIn = looseCount(m) === 0 && !hasOwnAsk
    const inPlace = o && milestone && canStandIn ? subjectInPlaceOf(o, milestone, items) : null
    /** A done milestone the person has seen, with no work left to show: its mark and its name alone. */
    const nameOnly = (row: MilestoneRow): MilestoneRow => ({
      ...row,
      text: null,
      isMuted: true,
      foldCount: 0,
      rows: [],
    })
    if (inPlace) {
      const isOther = (x: Subject) => x.id !== inPlace.id
      const isOtherClosed = (w: PartSplit['closed'][number]) => w.kind === 'delegate' || isOther(w.subject)
      const rest: PartSplit = {
        open: p.open.filter(isOther),
        closed: p.closed.filter(isOtherClosed),
        named: p.named.filter(isOtherClosed),
        foldedOpen: p.foldedOpen.filter(isOther),
      }
      // A closed subject the person has seen draws none of the delegates that finished under it: they are drawn apart.
      const isSeenClosed = !isNew(inPlace) && !isOpen(inPlace)
      const subjectRows = partRows([inPlace], isSeenClosed ? { ...ctx, running: [] } : ctx, 0)
      const restRows = workRows(rest)
      const others = o?.subjects.filter(x => x.into === null && isOther(x) && o.serves[x.id] === m.id)
      const asSubject = milestoneAsSubject(
        m,
        subjectRows,
        [...ownLinks([...subjectRows, ...restRows]), ...restRows],
        workCount(rest),
        others,
      )
      return isSeenDone(m, p) ? nameOnly(asSubject) : asSubject
    }
    const work = workRows(p)
    const rows = [...m.rows, ...ownLinks(work), ...looseRows(m.id, 1), ...work]
    return isSeenDone(m, p)
      ? nameOnly(m)
      : { ...m, rows, foldCount: rows.length === 0 ? 0 : workCount(p) + looseCount(m) }
  }
  const partOf = (n: number): PartSplit => underMilestones[n] ?? { open: [], closed: [], named: [], foldedOpen: [] }
  const milestones = g.milestones.map((m, n) => withRows(m, partOf(n)))

  return {
    ...g,
    milestonesLine:
      g.isMet && g.milestones.every((m, n) => isSeenDone(m, partOf(n))) ? metMilestonesLine(g.milestones) : null,
    bar: goalBar(milestones, g.isMet),
    milestones,
  }
}
