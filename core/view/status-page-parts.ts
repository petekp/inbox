import type { Child, Item, Milestone, Subject } from '../../types'
import { askMarkOf, heldToneOf, IDLE_MARK, SUBJECT_MARKS, WAITS_ON_YOU_MARK } from './help'
import type { StatusTone } from './help'
import { IDLE_AFTER_MS, isOpen } from '../domain/status-limits'
import { ago, cutAtPhrase, duration } from '../domain/text'
import { linkRows } from './status-links'
import type { StatusLink } from './status-links'
import type { ChildRow, StatusBranch, StatusCount, StatusRow, StatusStall } from './status-page'

/**
 * The most names a line of names shows, such as a named fold; it counts the rest as "+N more". Two names of up to
 * `NAME_KEPT` characters, a named fold's prefix and the count wrap to at most `STATUS_TEXT_LINES` lines in 31 cells, the
 * text width at the narrowest terminal dock, so omp, which cuts a row's text past that many lines, shows the whole line
 * there too.
 */
const LISTED_NAMES = 2
/** What ends a line of names that holds more names than it shows. */
export const namedFoldMore = (n: number) => `+${n} more`

/** The first `LISTED_NAMES` of `names`, joined by commas, then the count of the rest as "+N more". */
export function namedList(names: readonly string[]): string {
  const hidden = names.length - LISTED_NAMES

  return [...names.slice(0, LISTED_NAMES), ...(hidden > 0 ? [namedFoldMore(hidden)] : [])].join(', ')
}

/** What a named fold says before the names it holds. Each closed status gets its own fold, in this order. */
export const NAMED_FOLD_TEXT = { done: 'Done: ', dropped: 'Dropped: ' } as const

/**
 * Closed work the person has not seen: a subject, or a delegate that finished with no subject the list draws or names
 * to hold it.
 */
export type ClosedWork = { kind: 'subject'; subject: Subject } | { kind: 'delegate'; child: Child }

const closedAtOf = (w: ClosedWork): number =>
  w.kind === 'subject' ? (w.subject.closedAt ?? w.subject.changedAt) : (w.child.endedAt ?? w.child.startedAt)

/** `work` in the order the list draws it, newest first by when each closed. */
export const newestClosedFirst = (work: ClosedWork[]): ClosedWork[] =>
  [...work].sort((x, y) => closedAtOf(y) - closedAtOf(x))

/**
 * A part's closed work past its rows that the person has not seen, named in one fold for each closed status. Each fold
 * stands only for the work it names, so the work its "+N more" counts stays unseen and shows on a later visit.
 */
export const namedFolds = (prefix: string, named: ClosedWork[], depth: number): StatusRow[] =>
  (['done', 'dropped'] as const).flatMap(status => {
    const closed = named
      .filter(w => (w.kind === 'subject' ? w.subject.status : 'done') === status)
      .map(w => (w.kind === 'subject' ? w.subject : w.child))
    return closed.length === 0
      ? []
      : [
          {
            kind: 'fold' as const,
            id: `${prefix}also-${status}`,
            depth,
            ...SUBJECT_MARKS[status],
            text: `${NAMED_FOLD_TEXT[status]}${namedList(closed.map(x => x.name))}`,
            workIds: closed.slice(0, LISTED_NAMES).map(x => x.id),
          },
        ]
  })

/**
 * A part of the list's work: the open subjects it draws, its unseen closed work in the rows it draws and the rest a fold
 * names, and the open subjects it folds into a count.
 */
export type PartSplit = {
  open: Subject[]
  closed: ClosedWork[]
  named: ClosedWork[]
  foldedOpen: Subject[]
}

/** The most children drawn under one subject; the rest fold into "+ N more running". */
export const CHILD_ROWS = 3

const CHILD_MARK: { mark: string; tone: StatusTone } = SUBJECT_MARKS.working

/** The words a `counts` row gives each mark. */
const COUNT_WORDS: Record<'working' | 'waits-on-other', string> = {
  working: 'working',
  'waits-on-other': 'waiting',
}

/** The statuses a `counts` row counts, in the page's order of marks. Queued work gets no count. */
const COUNTED_STATUSES = ['working', 'waits-on-other'] as const

/** Whether the counts row counts `x`, and lists it once unfolded. */
export const isCounted = (x: Subject) => COUNTED_STATUSES.some(status => status === x.status)

/** Open subjects folded into one count for each status that is under way. */
export function countsByMark(folded: Subject[]): StatusCount[] {
  return COUNTED_STATUSES.flatMap(status => {
    const n = folded.filter(x => x.status === status).length
    return n === 0 ? [] : [{ ...SUBJECT_MARKS[status], text: `${n} ${COUNT_WORDS[status]}` }]
  })
}

const MERGED_PREFIX = 'merged in: '

/**
 * A subject's merged line, as "merged in: Sync retry", cut at a phrase to the one line `fits` allows. When its first
 * phrase does not fit, the line keeps that phrase whole and a look wraps it.
 */
export function mergedLine(merged: string, fits: (text: string) => boolean): string {
  return `${MERGED_PREFIX}${cutAtPhrase(merged, names => fits(`${MERGED_PREFIX}${names}`))}`
}

/** What separates a row's name from its stall word. */
export const STALL_GAP = ' · '

const DAY_MS = 24 * 60 * 60_000

/**
 * A subject's stall word: how long it has gone without a change, in whole days, once it is open past `IDLE_AFTER_MS` with no
 * child of it running. A subject an open ask holds up has none, since the ask under it says it waits.
 */
function subjectStall(x: Subject, isHeld: boolean, isWorkRunning: boolean, now: number): StatusStall | null {
  if (isHeld) return null
  const idleMs = now - x.changedAt
  const isIdle = isOpen(x) && !isWorkRunning && idleMs >= IDLE_AFTER_MS

  return isIdle ? { text: `idle ${Math.floor(idleMs / DAY_MS)}d`, tone: 'muted' } : null
}

/** Whether `c` runs and waits on no one: not a delegate at a question or an approval, and not one that finished. */
export function isChildWorking(c: Child): boolean {
  return c.endedAt === null && c.delegateState !== 'blocked'
}

/**
 * A name as `isNamedLikeSubject` and `textBeyondName` compare it: lower case, with no spaces, hyphens or underscores,
 * and no closing punctuation.
 */
const comparableName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[\s\-_]+/g, '')
    .replace(/[.!?:;,…]+$/, '')

/** A text level below the body's: muted, or faint, a step quieter, from `core/view/tones.ts:FAINT_TEXT_CONTRAST`. */
export type TextLevel = 'muted' | 'faint'

/** The level of a Status row's name: plain, muted, or faint, as `TextLevel` gives the quieter two. */
export type NameLevel = 'plain' | TextLevel

/** Whether a Status row is done (✓), so its name and the line under it draw faint and finished work reads settled. */
const isSettled = (row: { mark: string }) => row.mark === SUBJECT_MARKS.done.mark

/** The level of the line under a Status row's name: faint once the row is done, else muted. */
export const textLevelOf = (row: { mark: string }): TextLevel => (isSettled(row) ? 'faint' : 'muted')

/** The level of a Status parent's fold chevron and count: faint once the row is done, as its name is, else muted. */
export const foldLevelOf = (row: { mark: string }): TextLevel => (isSettled(row) ? 'faint' : 'muted')

/** The level of a Prev line, which says what a row or the goal was before it changed: faint under every row. */
export const WAS_LEVEL: TextLevel = 'faint'

/** The level of a Status row's name: faint once the row is done, else `otherwise`, the level its kind draws its name in. */
export const nameLevelOf = (row: { mark: string }, otherwise: NameLevel): NameLevel =>
  isSettled(row) ? 'faint' : otherwise

/** Whether two names read the same, so a row under another need not say its name again. */
export const isSameName = (a: string, b: string): boolean => comparableName(a) === comparableName(b)

/** `text`, or `null` when it only repeats the row's `name`, as `comparableName` compares them. */
export const textBeyondName = (name: string, text: string | null | undefined): string | null =>
  text && comparableName(text) !== comparableName(name) ? text : null

/**
 * Whether `c` is the only child of `x` and has the same name, so the subject's row says what the session says and
 * draws no row for it.
 */
function isNamedLikeSubject(x: Subject, under: readonly Child[]): boolean {
  return under.length === 1 && isSameName(under[0]!.name, x.name)
}

/**
 * What the one child that is named like its subject gives the subject's row: a moving mark while it works, ◆ while it
 * is blocked, and ✓ once it finished. A subject an open ask holds up keeps its own mark over a working or finished
 * child. A blocked child's ◆ replaces it, since the delegate waits on the person's answer or approval. Such a row has no
 * stall word.
 */
export function carriedByChild(
  c: Child,
  isHeld: boolean,
): Pick<StatusRow & { kind: 'subject' }, 'mark' | 'tone' | 'isRunning'> | null {
  if (c.delegateState === 'blocked') return { ...WAITS_ON_YOU_MARK, isRunning: false }
  if (c.delegateState === 'finished' && !isHeld) return { ...SUBJECT_MARKS.done, isRunning: false }
  if (isChildWorking(c) && !isHeld) return { ...SUBJECT_MARKS.working, isRunning: true }

  return null
}

/**
 * How a finished delegate no subject row holds reads under its name: its last note when Herdr showed one, else how long it ran
 * and how long ago it finished, as "Ran 40m, finished 2h ago".
 */
export function finishedLine(c: Pick<Child, 'startedAt' | 'endedAt' | 'summary'>, now: number): string | null {
  if (c.summary) return c.summary
  if (c.endedAt === null) return null
  const finished = ago(now - c.endedAt)

  return `Ran ${duration(c.endedAt - c.startedAt)}, finished ${finished}`
}

/** A child's row. `text` is the line under its name, which only a finished delegate no subject row holds draws. */
export function childRow(c: Child, branch: StatusBranch | null, depth: number, text: string | null = null): ChildRow {
  const marks =
    c.delegateState === 'finished' ? SUBJECT_MARKS.done : c.delegateState === 'blocked' ? WAITS_ON_YOU_MARK : CHILD_MARK

  return {
    kind: 'child',
    id: c.id,
    depth,
    ...marks,
    isRunning: isChildWorking(c),
    name: c.name,
    text,
    branch,
  }
}

/** A child the list draws apart from any subject row, and the shown milestone its subject serves, if any. */
export type LooseChild = { child: Child; milestoneId: string | null }

/**
 * The words of the item `ask` names, on one line, or its label when it has no words, or what kind of ask it is. Null
 * when it names no item.
 */
function askWords(items: readonly Item[], ask: { id: string } | null): string | null {
  const item = items.find(i => i.id === ask?.id)
  if (item === undefined) return null

  return (
    item.ask.replace(/\s+/g, ' ').trim() || item.label?.trim() || (item.kind === 'task' ? 'Open task' : 'Open question')
  )
}

/**
 * The open ask that holds up the subject or milestone above it, hung under that row on its tree line: the ask's mark,
 * ? for a question or □ for a task, its words on one line in the tone of its kind, then its View button. It is the
 * first row under the work it holds up and shows while the person has that work folded. `branch` is its place in a
 * subject's tree, as a child's: `last` while no other row under the subject follows it. It is null under a milestone, whose rows join
 * the milestone's column.
 */
export type StatusAskRow = {
  kind: 'ask'
  id: string
  depth: number
  mark: string
  tone: 'needsYou' | 'tasks'
  text: string
  ask: { id: string; kind: Item['kind'] }
  branch: StatusBranch | null
}

/** The ask row under the row `parentId`, for `ask`, or none when it names no item. */
export function askRows(
  parentId: string,
  ask: { id: string; kind: Item['kind'] } | null,
  items: readonly Item[],
  depth: number,
  branch: StatusBranch | null,
): StatusAskRow[] {
  const text = askWords(items, ask)
  if (ask === null || text === null) return []

  return [{ kind: 'ask', id: `${parentId}-ask`, depth, ...askMarkOf(ask.kind), text, ask, branch }]
}

/** What every part of the list reads to place and draw a subject. */
export type ListContext = {
  isNew: (x: Subject) => boolean
  isHeld: (x: Subject) => boolean
  /** The kinds of the open asks that hold `x` up, which set its mark's tone. */
  holdKindsOf: (x: Subject) => Item['kind'][]
  askSettingMarkOf: (x: Subject) => { id: string; kind: Item['kind'] } | null
  items: readonly Item[]
  /** The PRs and findings that hang under an open subject. */
  linksOf: (x: Subject) => StatusLink[]
  /** The PRs and findings that hang under an open milestone itself. */
  milestoneLinksOf: (m: Milestone) => StatusLink[]
  running: Child[]
  isTurnRunning: boolean
  now: number
}

/**
 * Subjects as rows at `depth`, in the order given, with their asks, links and children one step in under them.
 */
export function partRows(shown: Subject[], c: ListContext, depth: number): StatusRow[] {
  const rows: StatusRow[] = []
  for (const x of shown) {
    const under = c.running.filter(ch => ch.subjectId === x.id)
    const shownUnder = under.slice(0, CHILD_ROWS)
    const isMore = under.length > CHILD_ROWS
    const isRunning = x.status === 'working' && !c.isHeld(x) && (c.isTurnRunning || under.some(isChildWorking))
    const isIdle = x.status === 'working' && !isRunning
    const isWorkRunning = isRunning || under.some(ch => ch.endedAt === null)
    const lone = isOpen(x) && isNamedLikeSubject(x, under) ? under[0]! : null
    const carried = lone ? carriedByChild(lone, c.isHeld(x)) : null
    const hasChildRows = under.length > 0 && lone === null
    const links = linkRows(x.id, c.linksOf(x), depth + 1, hasChildRows ? 'mid' : 'last')
    const hasChildren = hasChildRows || links.length > 0
    const asks = askRows(x.id, c.askSettingMarkOf(x), c.items, depth + 1, hasChildren ? 'mid' : 'last')
    const ownMark = isIdle ? IDLE_MARK : SUBJECT_MARKS[x.status]
    const ownStall = subjectStall(x, c.isHeld(x), isWorkRunning, c.now)
    rows.push({
      kind: 'subject',
      id: x.id,
      depth,
      ...ownMark,
      ...(c.isHeld(x) ? { tone: heldToneOf(c.holdKindsOf(x)) } : {}),
      isRunning,
      ...carried,
      name: x.name,
      text: c.isNew(x) || isOpen(x) ? textBeyondName(x.name, x.text) : null,
      stall: asks.length === 0 && !carried ? ownStall : null,
      merged: c.isNew(x) ? x.merged : null,
      was: c.isNew(x) ? x.was : null,
      hasChildren,
      foldCount: lone === null ? under.length : 0,
      standsFor: lone?.id ?? null,
      ask: asks[0]?.ask ?? null,
    })
    rows.push(...asks, ...links)
    if (lone === null)
      rows.push(
        ...shownUnder.map((ch, n) => childRow(ch, n === shownUnder.length - 1 && !isMore ? 'last' : 'mid', depth + 1)),
      )
    const hidden = under.slice(CHILD_ROWS)
    const live = hidden.filter(ch => ch.delegateState !== 'finished')
    const isEveryHiddenRunning = live.length === hidden.length
    if (isMore)
      rows.push({
        kind: 'more',
        id: `${x.id}-more`,
        depth: depth + 1,
        text: `+ ${hidden.length} more${isEveryHiddenRunning ? ' running' : ''}`,
        branch: 'last',
        live: live.map((ch, n) => childRow(ch, n === hidden.length - 1 ? 'last' : 'mid', depth + 1)),
        finishedCount: hidden.length - live.length,
      })
  }

  return rows
}
