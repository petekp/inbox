import type { Child, Item, Ledger, Session, Subject } from '../../types'
import { isChildRunning, isChildShown, isSubjectSeen, workSeenAt } from '../domain/status-children'
import { canUndoStart } from '../domain/goal-suggestions'
import { isOpen, OPEN_SUBJECTS } from '../domain/status-limits'
import { statusSyncText } from '../domain/status-freshness'
import { prsHolding } from '../domain/status-prs'
import { statusSync } from './sync-state'
import type { StatusSync, TurnSync } from './sync-state'
import type { StatusTone } from './help'
import { askSettingMark, asksLinkedTo, goalPage } from './status-goal-page'
import type { GoalParts } from './status-goal-page'
import {
  childRow,
  childrenOf,
  isNamedLikeSubject,
  newestClosedFirst,
  partRows,
  textBeyondName,
} from './status-page-parts'
import type { ClosedWork, ListContext, OpenSplit, PartSplit, StatusAskRow } from './status-page-parts'
import { LINK_ROWS, linksOf, NO_LINK_TARGETS, subjectLinksOf } from './status-links'
import type { PrLine } from './pr-line'
import type { LinkTargets, StatusLinkRow } from './status-links'
import { headPart, withoutRepeatedNow } from './status-repeats'
import { suggestedGoals } from './suggested-goals'
import type { SuggestedGoal } from './suggested-goals'
import { buildGoalWithRows, partWithFolds } from './status-page-build'
import { finishedFold, isFinishedMilestone, MORE_OPEN_ID, workFold } from './status-work-folds'
import type { WorkFoldId } from './status-work-folds'

/** Closed rows a part draws for work that closed since the last look. The fold after them names the rest. */
const NEW_CLOSED_ROWS = 2

/** Where a row under a subject sits in its tree: `last` ends the line that ties the rows to the subject. */
export type StatusBranch = 'mid' | 'last'

/** The words after a row's name: how long a subject has been idle, as "idle 2d", or where a linked PR stands. An error is why a press on it failed. */
export type StatusStall = { text: string; tone: 'muted' | 'error' }

/**
 * One line of the Status's list, in the order to draw it. Each look lays out the parts; none chooses them. A subject
 * draws its name with its stall word after it, past `STALL_GAP`. A subject an open ask holds up keeps its own mark in
 * the tone of that ask's kind, and the ask hangs under it as an `ask` row.
 */
export type StatusRow = {
  /** How many steps in from the list's edge it draws: a subject under a milestone at 1, a child under that subject at 2. */ depth: number
} & (
  | {
      kind: 'subject'
      id: string
      mark: string
      tone: StatusTone
      /** Whether its work runs now, so a look animates the mark: this session's turn runs, or a child of it does. */
      isRunning: boolean
      name: string
      /** Where it stands. Null when it says nothing its name does not. */
      text: string | null
      /** "idle 2d" once it has gone without a change. Null while an ask hangs under it. */
      stall: StatusStall | null
      /** The names of the subjects merged into it, while the person has not seen them. */
      merged: string | null
      /** The plan a reversal replaced, while the person has not seen it. */
      was: string | null
      /** Whether link rows or rows of its children follow, so its tree line runs down from its mark. */
      hasChildren: boolean
      /** The delegate named like it, or a finished milestone's subject named like it, that the row stands for, or null. A look that shows the row has shown it. */
      standsFor: string | null
      /** The open ask hung under it as its `ask` row, a question before a task. Null while no open ask holds it up. */
      ask: { id: string; kind: Item['kind'] } | null
      /** The PRs it waits on or names, on the Status tab's page. `prParts` places them. */
      prs?: PrLine[]
    }
  | {
      kind: 'child'
      id: string
      mark: string
      tone: StatusTone
      /** Whether its work shows under way, as `isChildWorking` says. A look animates the mark while it is set. */
      isRunning: boolean
      name: string
      /** The line under its name, as `finishedLine` gives it for a finished delegate no subject row holds. Null for every other child. */
      text: string | null
      /**
       * Its place under its subject. Null when it is linked to no subject the list shows. It then sits first in the rows
       * of the milestone its subject serves, or in the fold of open work while the goal shows milestones, or else first
       * in the list after the goal.
       */
      branch: StatusBranch | null
    }
  /**
   * The children of a subject past `CHILD_ROWS`, as "+ 2 more running", or "+ 2 more" when one finished. It is always
   * the last row under its subject. Its branch is null under a subject drawn in a milestone's place, as a child's is.   */
  | { kind: 'more'; id: string; text: string; branch: 'last' | null }
  | Omit<StatusAskRow, 'depth'>
  | Omit<StatusLinkRow, 'depth'>
  /**
   * Rows folded into one line: open rows into a count, as "○ 2 more", or work that closed since the last look past the
   * rows drawn for it, named, as "✓ Done: Sync merge, Search speed".
   */
  | {
      kind: 'fold'
      id: string
      mark: string
      tone: StatusTone
      text: string
      /** The subjects and delegates a named fold names, which a look that shows it counts as seen. None for the open fold. */
      workIds: string[]
    }
  /**
   * The head's title over the list, under its own rule, with its description under it, while the head is apart from the
   * goal (`StatusPage.head`). The text is null, and the rule draws with no label, while no goal is set and the title
   * repeats a subject's name (`isTitleRepeated`).
   */
  | { kind: 'part'; id: string; text: string | null; description: string | null }
  /**
   * Work under a goal that the person opens and shuts in place: "27 more open", or "3 done". While it is open, a look
   * draws its `rows` after it at its own depth, as `unfoldedRows` gives them. Each look draws the chevron after `text`.
   */
  | { kind: 'work-fold'; id: WorkFoldId; text: string; rows: StatusRow[] }
)

export type ChildRow = StatusRow & { kind: 'child' }

/** What the Status page shows. Every look draws it as it is. */
export type StatusPage = GoalParts & {
  isEmpty: boolean
  /** The goals to start next, the strongest first. `suggestedPart` gives what a look draws of them. */
  suggested: SuggestedGoal[]
  /** Whether Undo can take off the suggested goal the person started. */
  canUndoStart: boolean
  /**
   * What the session is focused on now. The description is null until the Status call writes one. While a goal is
   * open, the goal draws it as its Now line. While no goal is set, and once the goal is met, since the work no longer
   * serves it, it is the heading of `rows`, as their first `part` row, when `headPart` keeps it: over rows, or while no goal is set and it has a description.
   */
  head: { title: string; description: string | null } | null
  /**
   * The list after the goal and its open milestones, whose rows are their `rows`. While a goal is open, it starts with
   * the open work the goal needs that sits under no milestone, then work outside the goal that waits on the person, then
   * the fold of the other open work, then the fold of finished work. Once a goal is met, the fold of what it finished
   * comes first, then the head and the rest of the work, as with no goal.
   */
  rows: StatusRow[]
  /** Whether the page is current. */
  sync: StatusSync
  /** The status line that says why the page is stale, or null while it is current. */
  syncText: string | null
}

/** The word a Prev line starts with, before the text it replaced: a subject's plan, a milestone's text, the goal before. */
export const WAS_LABEL = 'Prev: '
/** The mark before a Prev line's word. */
export const WAS_MARK = '↩'
/** What a Prev line starts with: its mark, then its word. */
export const WAS_PREFIX = `${WAS_MARK} ${WAS_LABEL}`

/** The most lines each text on a Status row wraps to: a name, where it stands, a was line. A look cuts past them with an ellipsis. */
export const STATUS_TEXT_LINES = 3

/** The order of subjects, from what needs the person to what is finished. */
const STATUS_PLACES = ['held', 'working', 'waits-on-other', 'queued', 'closed'] as const

type StatusPlace = (typeof STATUS_PLACES)[number]

export function statusPage(
  s: {
    ledger: Pick<Ledger, 'overview' | 'items'>
    presence: Session['presence']
    overviewFailure?: Session['overviewFailure']
    stop?: Session['stop']
    callFailures?: Session['callFailures']
  },
  now: number,
  turn: TurnSync = { is: 'fresh' },
  targets: LinkTargets = NO_LINK_TARGETS,
): StatusPage {
  const o = s.ledger.overview
  const sync = statusSync(s)
  const subjects = (o?.subjects ?? []).filter(x => x.into === null)
  const isNew = (x: Subject) => o === null || !isSubjectSeen(o, x)
  const heldIds = new Set(s.ledger.items.flatMap(i => o?.askSubjects[i.id] ?? []))
  const isHeld = (x: Subject) => isOpen(x) && heldIds.has(x.id)
  const holdKindsOf = (x: Subject) => s.ledger.items.filter(i => o?.askSubjects[i.id]?.includes(x.id)).map(i => i.kind)
  const askSettingMarkOf = (x: Subject): { id: string; kind: Item['kind'] } | null =>
    isHeld(x) ? askSettingMark(asksLinkedTo(s.ledger.items, o?.askSubjects ?? {}, x.id)) : null
  const placeOf = (x: Subject): StatusPlace =>
    isHeld(x) ? 'held' : x.status === 'done' || x.status === 'dropped' ? 'closed' : x.status
  const pageOrder = (x: Subject, y: Subject) =>
    STATUS_PLACES.indexOf(placeOf(x)) - STATUS_PLACES.indexOf(placeOf(y)) || y.changedAt - x.changedAt
  const isTurnRunning = s.presence.isTurnRunning && turn.is === 'fresh'
  const goalParts = goalPage(o, s.ledger.items, isTurnRunning)
  const finishedMilestones = (goalParts.goal?.milestones ?? []).filter(isFinishedMilestone)
  const openMilestones = (goalParts.goal?.milestones ?? []).filter(m => !isFinishedMilestone(m))
  const openMilestoneIds = new Set(openMilestones.map(m => m.id))
  const finishedMilestoneIds = new Set(finishedMilestones.map(m => m.id))
  const servedBy = (x: Subject) => (o?.goal ? o.serves[x.id] : undefined)
  /** The open milestone the page draws `x` under. */
  const milestoneOf = (x: Subject): string | null => {
    const id = servedBy(x)
    return id !== undefined && openMilestoneIds.has(id) ? id : null
  }
  const servesFinished = (x: Subject) => finishedMilestoneIds.has(servedBy(x) ?? '')
  const isGoalOpen = goalParts.goal !== null && !goalParts.goal.isMet
  /** Whether finished work of `holder`, or linked to none, belongs to the goal, whose finished work folds into one line. */
  const isGoalWork = (holder: Subject | undefined) =>
    isGoalOpen ||
    (holder !== undefined && (milestoneOf(holder) !== null || (!isOpen(holder) && servesFinished(holder))))
  /** Whether open work serves nothing the open goal still needs. Work not linked yet counts while a milestone is open. */
  const isOutsideGoal = (holder: Subject | undefined) => {
    if (!isGoalOpen || (holder !== undefined && milestoneOf(holder) !== null)) return false
    const isUnneeded = holder !== undefined && (servedBy(holder) === 'none' || servesFinished(holder))
    return isUnneeded || openMilestones.length > 0
  }
  const holderOf = (c: Child) => subjects.find(x => x.id === c.subjectId)
  const shownChildren = (o?.children ?? [])
    .filter(c => isChildShown(c, now, o === null ? null : workSeenAt(o, c.id)))
    .sort((x, y) => (y.lastActivityAt ?? y.startedAt) - (x.lastActivityAt ?? x.startedAt))
  const live = shownChildren.filter(c => isChildRunning(c, now))
  const finished = shownChildren.filter(c => !isChildRunning(c, now))
  const hasChildRow = (x: Subject) => (isGoalWork(x) ? live : shownChildren).some(c => c.subjectId === x.id)
  const canFold = (x: Subject) => !isHeld(x) && !isNew(x) && !hasChildRow(x)
  const laterIds = new Set(openMilestones.filter(m => m.place === 'later').map(m => m.id))
  const isFoldedUnderLater = (x: Subject) => laterIds.has(milestoneOf(x) ?? '') && canFold(x)
  // The open fold is chosen across all the work the goal needs, so a row's fold does not hang on where it sits. A row
  // that folds under Later anyway takes none of its rows.
  const open = subjects.filter(x => isOpen(x) && !isOutsideGoal(x) && !isFoldedUnderLater(x)).sort(pageOrder)
  const foldable = open.filter(canFold)
  const folded = foldable.slice(Math.max(0, OPEN_SUBJECTS - (open.length - foldable.length)))
  const isFolded = (x: Subject) => folded.includes(x) || isFoldedUnderLater(x)
  const openIn = (part: Subject[]): OpenSplit => ({
    open: part.filter(x => isOpen(x) && !isFolded(x)).sort(pageOrder),
    foldedOpen: part.filter(x => isOpen(x) && isFolded(x)).sort(pageOrder),
  })
  const closedWork = (isIncluded: (holder: Subject | undefined) => boolean): ClosedWork[] => {
    const isStoodFor = (x: Subject) => isNamedLikeSubject(x, childrenOf(shownChildren, x))
    /** A finished delegate that no row of its subject shows: an open one draws it apart while the goal folds it. */
    const isApart = (c: Child) => {
      const holder = holderOf(c)
      if (holder === undefined) return true
      return isOpen(holder) ? isGoalWork(holder) && !isStoodFor(holder) : !isNew(holder)
    }
    return newestClosedFirst([
      ...subjects
        .filter(x => !isOpen(x) && isNew(x) && isIncluded(x))
        .map((subject): ClosedWork => ({ kind: 'subject', subject })),
      ...finished
        .filter(c => isApart(c) && isIncluded(holderOf(c)))
        .map((child): ClosedWork => ({ kind: 'delegate', child })),
    ])
  }
  const ctx: ListContext = {
    isNew,
    isHeld,
    holdKindsOf,
    askSettingMarkOf,
    items: s.ledger.items,
    linksOf: x => (isOpen(x) ? subjectLinksOf(x, isHeld(x), targets, prsHolding(o, x.id)).slice(0, LINK_ROWS) : []),
    milestoneLinksOf: m => (isOpen(m) ? linksOf(m, targets, prsHolding(o, m.id)).slice(0, LINK_ROWS) : []),
    running: shownChildren,
    isFinishedApart: false,
    isTurnRunning,
    now,
  }
  const goalCtx: ListContext = { ...ctx, isFinishedApart: true }
  const listClosed = closedWork(holder => !isGoalWork(holder))
  const drawnClosed = listClosed.slice(0, NEW_CLOSED_ROWS)
  /** Running work that no subject's row draws. */
  const loose = live.filter(c => {
    const holder = holderOf(c)
    const isHolderDrawn = drawnClosed.some(w => w.kind === 'subject' && w.subject === holder)
    return holder === undefined || (!isOpen(holder) && !isHolderDrawn)
  })
  const looseRows = (children: Child[], depth: number): StatusRow[] => children.map(c => childRow(c, null, depth))
  const looseUnder = (milestoneId: string | null) =>
    loose.filter(c => {
      const holder = holderOf(c)
      return (holder === undefined ? null : milestoneOf(holder)) === milestoneId
    })
  const goalWork = closedWork(isGoalWork)
  const goal =
    goalParts.goal &&
    buildGoalWithRows({
      o,
      items: s.ledger.items,
      g: goalParts.goal,
      openMilestones: openMilestones.map(m => ({
        milestone: m,
        work: openIn(subjects.filter(x => milestoneOf(x) === m.id)),
        loose: looseRows(looseUnder(m.id), 1),
      })),
      hasUnseenWork: goalWork.length > 0,
      ctx: goalCtx,
    })
  const finishedRows =
    o === null || goal === null
      ? []
      : finishedFold({
          o,
          items: s.ledger.items,
          milestones: goal.milestonesLine === null ? finishedMilestones : [],
          work: goalWork,
          ctx: { ...goalCtx, running: finished },
        })
  const isBlocked = (c: Child) => c.delegateState === 'blocked'
  const apart = looseUnder(null)
  const looseOutside = apart.filter(c => isOutsideGoal(holderOf(c)))
  const outside = subjects.filter(x => isOpen(x) && isOutsideGoal(x)).sort(pageOrder)
  const waitsOnPerson = (x: Subject) => isHeld(x) || childrenOf(live, x).some(isBlocked)
  const listed = openIn(subjects.filter(x => milestoneOf(x) === null && !isOutsideGoal(x)))
  const looseListed = looseRows(
    apart.filter(c => !isOutsideGoal(holderOf(c))),
    0,
  )
  const goalRows = (): StatusRow[] => [
    ...looseListed,
    ...partRows(listed.open, goalCtx, 0),
    ...looseRows(looseOutside.filter(isBlocked), 0),
    ...partRows(outside.filter(waitsOnPerson), goalCtx, 0),
    ...workFold(MORE_OPEN_ID, [
      ...looseRows(
        looseOutside.filter(c => !isBlocked(c)),
        0,
      ),
      ...partRows([...listed.foldedOpen, ...outside.filter(x => !waitsOnPerson(x))].sort(pageOrder), goalCtx, 0),
    ]),
    ...finishedRows,
  ]
  const head = o?.head ? { title: o.head.title, description: textBeyondName(o.head.title, o.head.description) } : null
  const headedRows = (): StatusRow[] => {
    const part: PartSplit = { ...listed, closed: drawnClosed, named: listClosed.slice(NEW_CLOSED_ROWS) }
    const list = [...looseListed, ...partWithFolds('', part, ctx, 0)]
    return [...finishedRows, ...headPart(head, goalParts.goal, subjects, list), ...list]
  }
  const rows = isGoalOpen ? goalRows() : headedRows()

  const suggested = suggestedGoals(o, now)
  const page: StatusPage = {
    isEmpty: rows.length === 0 && goal === null && !goalParts.canRestoreGoal && suggested.length === 0,
    suggested,
    canUndoStart: o !== null && canUndoStart(o),
    head,
    ...goalParts,
    goal,
    rows,
    sync,
    syncText: statusSyncText(sync, now),
  }

  return withoutRepeatedNow(page, o)
}

/** The subjects and delegates a look counts as seen while `row` is on screen, by id. */
export function seenWorkIds(row: StatusRow): string[] {
  if (row.kind === 'fold') return row.workIds

  if (row.kind === 'child') return [row.id]
  if (row.kind !== 'subject') return []

  return row.standsFor === null ? [row.id] : [row.id, row.standsFor]
}
