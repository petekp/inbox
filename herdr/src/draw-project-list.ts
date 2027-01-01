import type { SessionKey } from '../../core/domain/session-tree'
import { NOT_NOW_KEY } from '../../core/view/help'
import { projectList, type ListedProject } from '../../core/view/project-list'
import { askedBy, canPutAway, PUT_AWAY_COPY, sessionOf, type PutAway } from '../../core/view/put-away'
import { holdsUpLineOf } from '../../core/view/rows'
import { SESSION_CARD_COPY, type CardRow } from '../../core/view/scoped-cards'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { FOLD_QUIET_MS, SETTLED_MS, type ListInput } from '../../core/view/timing'
import { button, isKeyStop, isOpenRow, type Block, type BodyLine, type Button, type RowBlock } from './blocks'
import { addReplyTarget } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-blocked-agent'
import { idsIn } from './draw-coordinator'
import type { ScopedActionTarget } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import type { PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import type { PutAwayDraw, PutAwayPress, SettlingAway } from './put-away'
import { iconOf, type SpaceIconsDraw } from './space-icons'

/** A waiting row of the project list, by its block, and the session it is from. */
export type ListedRow = { id: string; sessionKey: SessionKey }

/** The project list as a page last drew it, on any of its empty tabs. */
export type DrawnProjects = {
  /** The tab that drew it, or null before one did. */
  tab: ShownTab | null
  /** The projects as listed, whose order the next draw keeps once `isHeld`. */
  projects: readonly ListedProject[]
  /** Whether the first reads of the person's sessions are over, so the list holds still. */
  isHeld: boolean
  /** The row that waits in each project, or waited last. */
  rows: readonly ListedRow[]
  /** The blocks the cursor can be on. */
  stops: readonly string[]
  /** Whether it was drawn under the message of a page that can't show its own session. All its rows then stay. */
  isUnderMessage: boolean
}

export const NO_PROJECTS: DrawnProjects = {
  tab: null,
  projects: [],
  isHeld: false,
  rows: [],
  stops: [],
  isUnderMessage: false,
}

/**
 * Whether the person uses the list now: when they will have been quiet for `FOLD_QUIET_MS`, or null while they don't use
 * it. `holdsLeft` says that the list drew a project where nothing waits any more, which goes at that time.
 */
export type ListUse = { quietAt: number | null; holdsLeft: boolean }

export function listUseOf(listInput: ListInput | null, { projects }: DrawnProjects, now: number): ListUse {
  const quietAt = (listInput?.last ?? -Infinity) + FOLD_QUIET_MS

  return { quietAt: projects.length > 0 && now < quietAt ? quietAt : null, holdsLeft: projects.some(p => p.hasLeft) }
}

/** The person's projects with something for them, as the page of one session draws them. */
export type ProjectRows = {
  /** Whether the tab shows the whole list, under its empty text. */
  isWhole: boolean
  /** Whether the list waits for the first reads, so it is sorted again as they end. */
  isReading: boolean
  blocks: Block[]
  /** Every block, button and waiting row here, so a press on one goes to the row's own session. */
  ids: ReadonlySet<string>
  /** The put-away rows that their sessions no longer have. */
  gone: readonly string[]
  drawn: DrawnProjects
}

/** Under an open question: that only its terminal can answer a dialog, the work it holds up, or its session's goal. */
const contextOf = ({ ask, goal }: ScopedAskRow): string | null =>
  ask.kind === 'dialog' ? SESSION_CARD_COPY.waitsInItsTerminal : (holdsUpLineOf(ask.holdsUp) ?? goal)

function askBlock(row: ScopedAskRow, openLead: string, o: PageRows): RowBlock {
  if (row.settled) return scopedSettledBlock(row, row.settled, o)
  const entry = o.lookup(row.sessionKey)
  addReplyTarget(o.replyTargets, row, entry)

  return askRowBlock(row, {
    ui: o.ui,
    isSelected: `scoped:${row.key}` === o.ui.selectedKey,
    actions: o.actions,
    entry,
    age: null,
    openLead,
    opens: row.sessionKey,
    context: contextOf(row),
  })
}

/** What waits in a project, as a row on the page of session `pageKey`. */
const waitingBlock = ({ row, name }: ListedProject, pageKey: SessionKey | null, o: PageRows): RowBlock =>
  row.is === 'ask' ? askBlock(row.row, name, o) : blockedAgentBlock(row.agent, pageKey, null, o, name)

/** The same block built only to read, so none of its presses can run. */
const unpressedBlock = (project: ListedProject, o: PageRows): RowBlock =>
  waitingBlock(project, null, { ...o, ui: { ...o.ui, selectedKey: null }, actions: new Map(), replyTargets: new Map() })

/** Registers a press of Not now or its Undo on `row`, by the id of its button. */
function putAwayTarget(id: string, row: CardRow, is: PutAwayPress['is'], closedAt?: number): ScopedActionTarget {
  const sessionKey = sessionOf(row)
  const putAway = { is, row: { id: row.id, sessionKey, asked: askedBy(row) } }
  return { id, sessionKey, label: '', preconditions: [], putAway, ...(closedAt && { closedAt }) }
}

/** An open row's Not now, after its own buttons. A row with an open field has none. */
function notNowButtons(row: CardRow, open: RowBlock, { canSave }: PutAwayDraw, actions: PageRows['actions']): Button[] {
  const isOpen = open.isSelected && open.isCollapsed !== true && open.field === null
  if (!isOpen || !canSave || !canPutAway(row)) return []
  const id = `${row.id} not-now`
  actions.set(id, putAwayTarget(id, row, 'not-now'))

  return [button(id, PUT_AWAY_COPY.notNow, 'quiet', { is: 'nothing' }, NOT_NOW_KEY)]
}

/** The row in the place it had, just after Not now, with its Undo. */
function putAwayBlock(project: ListedProject, { row: { at }, canUndo }: SettlingAway, o: PageRows): RowBlock {
  const { row } = project
  const { kind, id, depth, title, age, mark } = unpressedBlock(project, o)
  const undoId = `${row.id} put-away undo`
  const undo = { ...button(undoId, PUT_AWAY_COPY.undo, 'normal'), runsOutAt: at + SETTLED_MS }
  if (canUndo) o.actions.set(undoId, putAwayTarget(undoId, row, 'undo', at))

  return {
    ...{ kind, id, depth, title, age },
    mark: mark && { ...mark, tone: 'muted', isRunning: false },
    isAgeHidden: true,
    feedback: null,
    settled: { label: PUT_AWAY_COPY.settled, markTint: null, at, keepsUndoSpace: !canUndo },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: canUndo ? [undo] : [],
    field: null,
  }
}

function rowOf(project: ListedProject, pageKey: SessionKey, putAway: PutAwayDraw, o: PageRows): RowBlock {
  const { row } = project
  const settling = putAway.settling.find(s => s.row.id === row.id && s.row.asked === askedBy(row))
  if (settling) return putAwayBlock(project, settling, o)
  const block = waitingBlock(project, pageKey, o)

  return { ...block, buttons: [...block.buttons, ...notNowButtons(row, block, putAway, o.actions)] }
}

/** A project the person can't press: one whose session can't be read, or one where nothing waits any more. */
const stillBlock = (project: ListedProject): RowBlock => ({
  kind: 'row',
  id: project.row.id,
  depth: 0,
  mark: null,
  title: project.words,
  age: null,
  feedback: null,
  settled: null,
  isDim: project.isUnread,
  isSelectable: false,
  isSelected: false,
  body: [],
  buttons: [],
  field: null,
})

/**
 * `block` as a project's row on an empty tab, with the project's icon for its mark. While it is closed it shows nothing
 * under its title but why a message was not sent. Open, its first line has the project's name and where the row came
 * from, and the next one what a pull request needs.
 */
function listedBlock(project: ListedProject, block: RowBlock, icons: SpaceIconsDraw): RowBlock {
  const { source, ...row } = block
  const isOpen = isOpenRow(row)
  const isLineLeftOut = !isOpen && row.settled === null && row.feedback?.tone !== 'error'
  const [first, ...rest] = row.body
  const need: BodyLine[] = isOpen && source !== undefined ? [{ part: 'context', text: source, tone: 'muted' }] : []

  return {
    ...row,
    age: null,
    body: [...(first ? [first] : []), ...need, ...rest],
    feedback: isLineLeftOut ? null : row.feedback,
    icon: iconOf(project, icons),
  }
}

/**
 * The person's projects with something for them, on empty `tab` of session `pageKey`'s page, out of `view`, which
 * holds every session. `last` is the list as it was last drawn, and `inUse` its rows that the person has open or has
 * just pressed. It is sorted afresh as the person comes to it, which `isOpening` says, and while `isReading`. With
 * `isKeptOnly`, the tab has something of its own, so only the rows in use stay.
 */
export function drawProjectList(
  o: {
    view: ScopedView
    pageKey: SessionKey
    tab: ShownTab
    last: DrawnProjects
    isOpening: boolean
    isReading: boolean
    inUse: ReadonlySet<string>
    isKeptOnly: boolean
    isUnderMessage: boolean
    putAway: PutAwayDraw
    listUse: ListUse
    icons: SpaceIconsDraw
  },
  rows: PageRows,
): ProjectRows {
  const { view, pageKey, tab, last, isOpening, isReading, inUse, isKeptOnly, isUnderMessage, putAway, listUse, icons } =
    o
  const away: readonly PutAway[] = putAway.rows
  const isSorting = isOpening || isReading
  const spaces = new Map(view.terminals.flatMap(t => (t.sessionKey && t.space ? [[t.sessionKey, t.space]] : [])))
  const list = projectList(view, pageKey, {
    last: last.projects,
    isSorting,
    inUse,
    isListInUse: listUse.quietAt !== null,
    putAway: away,
    spaceOf: key => spaces.get(key) ?? null,
  })
  const isStill = (p: ListedProject) => p.isUnread || p.hasLeft
  const isStillUsed = (p: ListedProject) => !isStill(p) && inUse.has(p.row.id)
  const projects = isKeptOnly ? list.projects.filter(isStillUsed) : list.projects
  const blocks = projects.map(p => listedBlock(p, isStill(p) ? stillBlock(p) : rowOf(p, pageKey, putAway, rows), icons))
  const waiting = projects.map(({ row }) => ({ id: row.id, sessionKey: sessionOf(row) }))

  return {
    isWhole: !isKeptOnly && projects.length > 0,
    isReading: !isKeptOnly && isReading,
    blocks,
    ids: new Set([...blocks.flatMap(idsIn), ...waiting.map(r => r.id)]),
    gone: list.gone,
    drawn: {
      tab,
      projects: isKeptOnly ? last.projects : list.projects,
      isHeld: isKeptOnly ? last.isHeld : !isReading,
      rows: waiting,
      stops: blocks.filter(isKeyStop).map(b => b.id),
      isUnderMessage,
    },
  }
}

/** How many projects a tab lists that has nothing of its own to show. */
export const listedCount = (projects: ProjectRows | null | undefined): number =>
  projects?.isWhole ? projects.blocks.length : 0

/** A tab's blocks, then its projects, which stand apart from rows of its own. */
export function withProjects(blocks: Block[], projects: ProjectRows | null): Block[] {
  if (projects === null || projects.blocks.length === 0) return blocks

  return [...blocks, ...(projects.isWhole ? [] : [{ kind: 'gap', id: 'gap projects' } as const]), ...projects.blocks]
}
