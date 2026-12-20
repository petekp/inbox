import type { Child, Item, Ledger, Subject } from '../../types'
import { isChildRunning } from '../domain/status-children'
import { isOpen } from '../domain/status-limits'
import { SUBJECT_MARKS } from './help'
import { metMilestonesFold } from './status-goal-page'
import type { GoalParts, MilestoneRow } from './status-goal-page'
import {
  childRow,
  countsByMark,
  finishedLine,
  finishedRows,
  isCounted,
  namedFolds,
  partRows,
  textBeyondName,
} from './status-page-parts'
import type { ListContext, PartSplit } from './status-page-parts'
import { doneRepeatOf, milestoneAsSubject, subjectInPlaceOf } from './status-repeats'
import type { StatusRow } from './status-page'

/** Closed rows drawn for work that closed since the last look. The fold after them names the rest. */
export const NEW_CLOSED_ROWS = 2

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
      subjectIds: [],
    },
  ]
}

/**
 * A part's seen finished work as one done fold `depth` steps in, which holds its subjects and the finished delegates
 * the person has seen that no subject holds. It reads "N more done" while finished rows still show above it. One
 * finished row draws as itself unless `foldsAlone`.
 */
function doneFoldRows(
  prefix: string,
  done: Subject[],
  newClosed: Subject[],
  foldCtx: ListContext,
  depth: number,
  settled: Child[],
  foldsAlone: boolean,
): StatusRow[] {
  if (done.length + settled.length === 0) return []
  if (done.length + settled.length === 1 && !foldsAlone)
    return [
      ...partRows(done, foldCtx, depth),
      ...settled.map(c => childRow(c, null, depth, finishedLine(c, foldCtx.now))),
    ]

  return [
    {
      kind: 'done-fold',
      id: `${prefix}done`,
      depth,
      text: `${done.length + settled.length}${newClosed.some(x => x.status === 'done') ? ' more' : ''} done`,
      rows: finishedRows(done, settled, foldCtx, depth + 1),
    },
  ]
}

/** A part's rows `depth` steps in: its work in the page's order with its folds, as the list after the goal folds. */
export function foldedPartRows(
  prefix: string,
  p: PartSplit,
  ctx: ListContext,
  foldCtx: ListContext,
  depth: number,
  settled: Child[] = [],
  foldsAlone = false,
): StatusRow[] {
  return [
    ...partRows(
      p.shown,
      ctx,
      depth,
      openFoldRows(prefix, p.foldedOpen, ctx, depth),
      namedFolds(prefix, p.named, depth),
    ),
    ...doneFoldRows(prefix, p.foldedDone, p.newClosed, foldCtx, depth, settled, foldsAlone),
  ]
}

/** Builds the Other work rows: open subjects, folded counts/folds, unseen closed rows, and seen done work. */
export function buildOtherRows(args: {
  hasMilestones: boolean
  otherShown: Subject[]
  otherFolded: Subject[]
  otherUnseenClosed: Subject[]
  otherNewClosed: Subject[]
  settled: Child[]
  looseRows: (milestoneId: string | null, depth: number) => StatusRow[]
  ctx: ListContext
  foldCtx: ListContext
  isUnneeded: (x: Subject) => boolean
  pageOrder: (x: Subject, y: Subject) => number
}): StatusRow[] {
  const { hasMilestones, otherShown, otherFolded, otherUnseenClosed, otherNewClosed, settled, looseRows } = args
  const { ctx, foldCtx, isUnneeded, pageOrder } = args
  const otherCountedSubjects = otherFolded.filter(x => isOpen(x) && isUnneeded(x) && isCounted(x))
  const otherCounts = countsByMark(otherCountedSubjects)
  const afterOtherOpen: StatusRow[] = [
    ...openFoldRows(
      'other-',
      otherFolded.filter(x => isOpen(x) && !isUnneeded(x)),
      ctx,
      0,
    ),
    ...(otherCounts.length === 0
      ? []
      : [
          {
            kind: 'counts' as const,
            id: 'other-counts',
            depth: 0,
            counts: otherCounts,
            rows: partRows([...otherCountedSubjects].sort(pageOrder), foldCtx, 1),
          },
        ]),
  ]

  return [
    ...(hasMilestones ? looseRows(null, 0) : []),
    ...partRows(otherShown, ctx, 0, afterOtherOpen, namedFolds('other-', otherUnseenClosed.slice(NEW_CLOSED_ROWS), 0)),
    ...doneFoldRows(
      'other-',
      otherFolded.filter(x => x.status === 'done'),
      otherNewClosed,
      foldCtx,
      0,
      hasMilestones ? settled : [],
      false,
    ),
  ]
}

/**
 * `p` with the done subjects `isRepeat` names placed so their milestone's name draws once. While new, each takes the
 * first closed rows, ahead of the named fold, which would name it. One with no line beyond its name goes into the done
 * fold at once, since its row would show nothing.
 */
function withDoneRepeats(p: PartSplit, isRepeat: (x: Subject) => boolean): PartSplit {
  const unseen = [...p.newClosed, ...p.named]
  if (!unseen.some(isRepeat)) return p
  const hasLine = (x: Subject) => textBeyondName(x.name, x.text) !== null
  const rowsFirst = [...unseen.filter(x => isRepeat(x) && hasLine(x)), ...unseen.filter(x => !isRepeat(x))]
  const newClosed = rowsFirst.slice(0, NEW_CLOSED_ROWS)

  return {
    shown: [...p.shown.filter(isOpen), ...[...newClosed].sort((x, y) => y.changedAt - x.changedAt)],
    newClosed,
    named: rowsFirst.slice(NEW_CLOSED_ROWS),
    foldedOpen: p.foldedOpen,
    foldedDone: [...unseen.filter(x => isRepeat(x) && !hasLine(x)), ...p.foldedDone],
  }
}

/** A repeat's row drawn without its name: where it stands takes the name's place. */
const withoutRepeatedNames = (rows: StatusRow[], isRepeat: (id: string) => boolean): StatusRow[] =>
  rows.map(r => (r.kind === 'subject' && isRepeat(r.id) && r.text ? { ...r, name: r.text, text: null } : r))

/** Attaches each milestone's linked rows, draws a subject named alike in its milestone's place, and folds met milestones. */
export function buildGoalWithRows(args: {
  o: Ledger['overview']
  items: readonly Item[]
  g: GoalParts['goal']
  underMilestones: PartSplit[]
  loose: { milestoneId: string | null; child: Child }[]
  looseRows: (milestoneId: string | null, depth: number) => StatusRow[]
  running: Child[]
  look: number | null
  now: number
  isNew: (x: Subject) => boolean
  ctx: ListContext
  foldCtx: ListContext
}) {
  const { o, items, g, underMilestones, loose, looseRows, running, look, now, isNew, ctx, foldCtx } = args
  if (!g) return null

  const isWorkClosed = (m: MilestoneRow, p: PartSplit) =>
    p.foldedOpen.length === 0 &&
    !p.shown.some(isOpen) &&
    !running.some(
      c =>
        isChildRunning(c, now) &&
        (p.shown.some(x => x.id === c.subjectId) || loose.some(l => l.child === c && l.milestoneId === m.id)),
    )
  const workCount = (p: PartSplit) => p.shown.length + p.named.length + p.foldedOpen.length + p.foldedDone.length
  const isAllSeen = (m: MilestoneRow, p: PartSplit) =>
    p.shown.length + p.named.length + p.foldedOpen.length === 0 && !loose.some(l => l.milestoneId === m.id)

  const withRows = (m: MilestoneRow, split: PartSplit): MilestoneRow => {
    const milestone = o?.milestones.find(x => x.id === m.id)
    const isRepeat = o && milestone ? doneRepeatOf(o, milestone) : () => false
    const isRepeatId = (id: string) => o?.subjects.some(x => x.id === id && isRepeat(x)) ?? false
    const p = withDoneRepeats(split, isRepeat)
    const partFoldRows = (q: PartSplit) =>
      withoutRepeatedNames(foldedPartRows(`${m.id}-`, q, ctx, foldCtx, 1, [], q.foldedDone.some(isRepeat)), isRepeatId)
    const hasLooseWork = loose.some(l => l.milestoneId === m.id)
    const hasOwnAsk = m.rows.length > 0
    const inPlace = o && milestone && !hasLooseWork && !hasOwnAsk ? subjectInPlaceOf(o, milestone, items) : null
    const changedAt = milestone?.changedAt ?? Infinity
    const isShrunk = m.place === 'done' && look !== null && changedAt <= look && isAllSeen(m, p)
    const shrunk = (row: MilestoneRow, done: Subject[]): MilestoneRow => ({
      ...row,
      text: null,
      isMuted: true,
      foldId: done.length > 0 ? `${m.id}-done` : null,
      foldCount: 0,
      rows: finishedRows(done, [], foldCtx, 1),
    })
    if (inPlace) {
      const isOther = (x: Subject) => x.id !== inPlace.id
      const rest: PartSplit = {
        shown: p.shown.filter(isOther),
        newClosed: p.newClosed.filter(isOther),
        named: p.named.filter(isOther),
        foldedOpen: p.foldedOpen.filter(isOther),
        foldedDone: p.foldedDone.filter(isOther),
      }
      const asSubject = milestoneAsSubject(
        m,
        partRows([inPlace], isNew(inPlace) || isOpen(inPlace) ? ctx : foldCtx, 0),
        partFoldRows(rest),
        workCount(rest),
      )
      return isShrunk ? shrunk(asSubject, rest.foldedDone) : asSubject
    }
    const rows = [...m.rows, ...looseRows(m.id, 1), ...partFoldRows(p)]
    return isShrunk
      ? shrunk(m, p.foldedDone)
      : {
          ...m,
          rows,
          foldCount: rows.length === 0 ? 0 : workCount(p) + loose.filter(l => l.milestoneId === m.id).length,
        }
  }

  return {
    ...g,
    milestonesFold: o?.goal
      ? metMilestonesFold(o.goal, g.milestones, m => isWorkClosed(m, underMilestones[g.milestones.indexOf(m)]!))
      : null,
    milestones: g.milestones.map((m, n) => withRows(m, underMilestones[n]!)),
  }
}
