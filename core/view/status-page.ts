import type { Child, Item, Ledger, Session, Subject } from '../../types'
import { isChildRunning, isChildShown, isSubjectSeen, workSeenAt } from '../domain/status-children'
import { isOpen, OPEN_SUBJECTS } from '../domain/status-limits'
import { statusSyncText } from '../domain/status-freshness'
import { prsHolding } from '../domain/status-prs'
import { statusSync } from './sync-state'
import type { StatusSync, TurnSync } from './sync-state'
import type { StatusTone } from './help'
import { askSettingMark, asksLinkedTo, goalPage } from './status-goal-page'
import type { GoalParts, MilestoneRow } from './status-goal-page'
import { childRow, newestClosedFirst, textBeyondName } from './status-page-parts'
import type { ClosedWork, ListContext, LooseChild, PartSplit, StatusAskRow } from './status-page-parts'
import { linksOf, NO_LINK_TARGETS, subjectLinksOf } from './status-links'
import type { LinkTargets, StatusLinkRow } from './status-links'
import { doneRepeatOf, headPart, withoutRepeatedNow } from './status-repeats'
import { buildGoalWithRows, buildOtherRows, partWithFolds } from './status-page-build'

/** Closed rows a part draws for work that closed since the last look. The fold after them names the rest. */
const NEW_CLOSED_ROWS = 2

/** Where a row under a subject sits in its tree: `last` ends the line that ties the rows to the subject. */
export type StatusBranch = 'mid' | 'last'

/** The muted words after a row's name: how long a subject has been idle, as "idle 2d", or where a linked PR stands. */
export type StatusStall = { text: string; tone: 'muted' }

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
      /** Whether link rows or rows of its children follow, so its tree line runs down from its mark while it is not folded. */
      hasChildren: boolean
      /** Its children, which a fold on its name hides. 0 while it draws none, and its name then takes no press. */
      foldCount: number
      /** The delegate named like it that the row stands for, or null. A look that shows the row has shown it. */
      standsFor: string | null
      /** The open ask hung under it as its `ask` row, a question before a task. Null while no open ask holds it up. */
      ask: { id: string; kind: Item['kind'] } | null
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
       * of the milestone its subject serves, or else first in the list after the goal, under Other work while the goal
       * shows milestones.
       */
      branch: StatusBranch | null
    }
  /**
   * The children of a subject past `CHILD_ROWS`, as "+ 2 more running", or "+ 2 more" when one finished. It is always
   * the last row under its subject. Its branch is null under a subject drawn in a milestone's place, as a child's is.
   * `live` holds the rows of those that run or wait, which a coordinator's page draws in its place, and `finishedCount`
   * counts the others.
   */
  | { kind: 'more'; id: string; text: string; branch: 'last' | null; live: ChildRow[]; finishedCount: number }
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
   * Where the work the goal does not need starts, under its own rule: "Other work", or the head's title with its
   * description under it while the head is apart from the goal (`StatusPage.head`). The text is null, and the rule
   * draws with no label, while no goal is set and the title repeats a subject's name (`isTitleRepeated`).
   */
  | { kind: 'part'; id: string; text: string | null; description: string | null; isTitle: boolean }
  /**
   * Seen open rows of the work the goal does not need, folded into a count for each mark that is under way, as "Also
   * open: ● 5 working · ◌ 8 waiting ›". Folded queued rows get no count. While the person has it
   * unfolded, a look draws its `rows` after it, one step in, as `unfoldedRows` gives them.
   */
  | { kind: 'counts'; id: string; counts: StatusCount[]; rows: StatusRow[] }
)

export type ChildRow = StatusRow & { kind: 'child' }

/** One mark's share of a `counts` row. */
export type StatusCount = { mark: string; tone: StatusTone; text: string }

/** What the Status page shows. Every look draws it as it is. */
export type StatusPage = GoalParts & {
  isEmpty: boolean
  /**
   * What the session is focused on now. The description is null until the Status call writes one. While a goal is
   * open, the goal draws it as its Now line. While no goal is set, and once the goal is met, since the work no longer
   * serves it, it is the heading of `rows`, as their first `part` row, when `headPart` keeps it: over rows, or while no goal is set and it has a description.
   */
  head: { title: string; description: string | null } | null
  /**
   * The list after the goal. Rows under a milestone are its `rows`. While the goal shows milestones, every other row
   * sits under Other work, so only milestones and their rows draw between the goal and Other work. Otherwise work not
   * linked to a milestone comes first, then Other work.
   */
  rows: StatusRow[]
  /** Whether the page is current. */
  sync: StatusSync
  /** The status line that says why the page is stale, or null while it is current. */
  syncText: string | null
}

const OTHER_WORK = 'Other work'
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
  collapsed: readonly string[] = [],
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
  const milestoneIds = new Set((goalParts.goal?.milestones ?? []).map(m => m.id))
  const servedBy = (x: Subject) => (o?.goal ? o.serves[x.id] : undefined)
  /** The milestone the page draws `x` under: one it serves that the goal shows. */
  const milestoneOf = (x: Subject): string | null => {
    const to = servedBy(x)
    return to !== undefined && milestoneIds.has(to) ? to : null
  }
  const hasMilestones = milestoneIds.size > 0
  const isUnneeded = (x: Subject) => servedBy(x) === 'none'
  const isOther = (x: Subject) => isUnneeded(x) || (hasMilestones && milestoneOf(x) === null)
  const running = (o?.children ?? [])
    .filter(c => isChildShown(c, now, o === null ? null : workSeenAt(o, c.id)))
    .sort((x, y) => (y.lastActivityAt ?? y.startedAt) - (x.lastActivityAt ?? x.startedAt))
  const hasChildRow = (x: Subject) => running.some(c => c.subjectId === x.id)
  const needed = subjects.filter(x => !isUnneeded(x))
  const main = needed.filter(x => !isOther(x))
  const other = subjects.filter(isOther)
  const canFold = (x: Subject) => !isHeld(x) && !isNew(x) && !hasChildRow(x)
  const laterIds = new Set((goalParts.goal?.milestones ?? []).filter(m => m.place === 'later').map(m => m.id))
  const isFoldedUnderLater = (x: Subject) => laterIds.has(milestoneOf(x) ?? '') && canFold(x)
  // The open fold is chosen across all the work the goal needs, so a row's fold does not hang on where it sits. A row
  // that folds under Later anyway takes none of its rows.
  const open = needed.filter(x => isOpen(x) && !isFoldedUnderLater(x)).sort(pageOrder)
  const foldable = open.filter(canFold)
  const folded = foldable.slice(Math.max(0, OPEN_SUBJECTS - (open.length - foldable.length)))
  const isFoldedOther = (x: Subject) => (isUnneeded(x) ? canFold(x) : folded.includes(x))
  /** Finished delegates the person has not seen that no open or unseen subject holds, with the milestone each serves. */
  const finishedAlone = running.flatMap((child): LooseChild[] => {
    const holder = subjects.find(x => x.id === child.subjectId)
    const isHeldByRow = holder !== undefined && (isOpen(holder) || isNew(holder))
    return isChildRunning(child, now) || isHeldByRow
      ? []
      : [{ child, milestoneId: holder === undefined ? null : milestoneOf(holder) }]
  })
  const finishedUnder = (milestoneId: string | null) =>
    finishedAlone.filter(l => l.milestoneId === milestoneId).map(l => l.child)
  /** A part's split. A milestone's repeats, as `isRepeat` gives them, take the closed rows first, since a row leaves out their name. */
  const split = (
    part: Subject[],
    finished: Child[],
    isFolded: (x: Subject) => boolean,
    isRepeat: (x: Subject) => boolean = () => false,
  ): PartSplit => {
    const newClosed = part.filter(x => !isOpen(x) && isNew(x))
    const asWork = (subject: Subject): ClosedWork => ({ kind: 'subject', subject })
    const unseenClosed = [
      ...newestClosedFirst(newClosed.filter(isRepeat).map(asWork)),
      ...newestClosedFirst([
        ...newClosed.filter(x => !isRepeat(x)).map(asWork),
        ...finished.map((child): ClosedWork => ({ kind: 'delegate', child })),
      ]),
    ]
    const openWork = part.filter(isOpen)
    return {
      open: openWork.filter(x => !isFolded(x)).sort(pageOrder),
      closed: unseenClosed.slice(0, NEW_CLOSED_ROWS),
      named: unseenClosed.slice(NEW_CLOSED_ROWS),
      foldedOpen: openWork.filter(isFolded),
    }
  }
  const isFoldedMain = (x: Subject) => folded.includes(x)
  const finishedApart = finishedUnder(null)
  const top = split(
    main.filter(x => milestoneOf(x) === null),
    hasMilestones ? [] : finishedApart,
    isFoldedMain,
  )
  const underMilestones = (goalParts.goal?.milestones ?? []).map(m => {
    const milestone = o?.milestones.find(x => x.id === m.id)
    return split(
      main.filter(x => milestoneOf(x) === m.id),
      finishedUnder(m.id),
      m.place === 'later' ? x => isFoldedMain(x) || canFold(x) : isFoldedMain,
      o && milestone ? doneRepeatOf(o, milestone) : undefined,
    )
  })
  const otherWork = split(other, hasMilestones ? finishedApart : [], isFoldedOther)
  const shownIds = new Set(
    [top, ...underMilestones, otherWork].flatMap(p => [
      ...p.open.map(x => x.id),
      ...p.closed.flatMap(w => (w.kind === 'subject' ? [w.subject.id] : [])),
    ]),
  )
  const ctx: ListContext = {
    isNew,
    isHeld,
    holdKindsOf,
    askSettingMarkOf,
    items: s.ledger.items,
    linksOf: x => (isOpen(x) ? subjectLinksOf(x, isHeld(x), targets, prsHolding(o, x.id)) : []),
    milestoneLinksOf: m => (isOpen(m) ? linksOf(m, targets, prsHolding(o, m.id)) : []),
    running,
    isTurnRunning,
    now,
  }
  const loose = running.flatMap((child): LooseChild[] => {
    if (!isChildRunning(child, now) || shownIds.has(child.subjectId ?? '')) return []
    const holder = subjects.find(x => x.id === child.subjectId)
    return [{ child, milestoneId: holder === undefined ? null : milestoneOf(holder) }]
  })
  /** Loose running work drawn first in a milestone's rows, or with `null` first in the list after the goal. */
  const looseRows = (milestoneId: string | null, depth: number): StatusRow[] =>
    loose.filter(l => l.milestoneId === milestoneId).map(l => childRow(l.child, null, depth))
  const otherRows = buildOtherRows({
    other: otherWork,
    looseRows: hasMilestones ? looseRows(null, 0) : [],
    ctx,
    isUnneeded,
    pageOrder,
  })
  const head = o?.head ? { title: o.head.title, description: textBeyondName(o.head.title, o.head.description) } : null
  const g = goalParts.goal
  const listRows: StatusRow[] = [
    ...(hasMilestones ? [] : looseRows(null, 0)),
    ...partWithFolds('', top, ctx, 0),
    ...(otherRows.length > 0
      ? [
          { kind: 'part' as const, id: 'other', depth: 0, text: OTHER_WORK, description: null, isTitle: false },
          ...otherRows,
        ]
      : []),
  ]
  const headRows = headPart(head, g, subjects, listRows)
  const rows: StatusRow[] = [
    ...headRows,
    ...(headRows.length > 0 && listRows[0]?.id === 'other' ? listRows.slice(1) : listRows),
  ]
  const goal = buildGoalWithRows({
    o,
    items: s.ledger.items,
    g,
    underMilestones,
    loose,
    looseRows,
    isNew,
    ctx,
  })

  return withoutRepeatedNow(
    {
      isEmpty: rows.length === 0 && goal === null && !goalParts.canRestoreGoal,
      head,
      ...goalParts,
      goal,
      rows,
      sync,
      syncText: statusSyncText(sync, now),
    },
    o,
    id => collapsed.includes(id),
  )
}

/** The subjects and delegates a look counts as seen while `row` is on screen, by id. */
export function seenWorkIds(row: StatusRow): string[] {
  if (row.kind === 'fold') return row.workIds

  if (row.kind === 'child') return [row.id]
  if (row.kind !== 'subject') return []

  return row.standsFor === null ? [row.id] : [row.id, row.standsFor]
}

/** The work a look counts as seen while the milestone's name is on screen: it, and the subject drawn in its place. */
export function seenMilestoneIds(m: Pick<MilestoneRow, 'id' | 'subject'>): string[] {
  return [m.id, ...(m.subject ? seenWorkIds(m.subject) : [])]
}
