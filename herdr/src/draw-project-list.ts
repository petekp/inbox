import type { SessionKey } from '../../core/domain/session-tree'
import { NOT_NOW_KEY } from '../../core/view/help'
import { projectList, type ListedProject } from '../../core/view/project-list'
import { askedBy, canPutAway, PUT_AWAY_COPY, sessionOf, type PutAway } from '../../core/view/put-away'
import { holdsUpLineOf } from '../../core/view/rows'
import { isOpenRow, SESSION_CARD_COPY, type CardRow } from '../../core/view/scoped-cards'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { SETTLED_MS } from '../../core/view/timing'
import { button, isKeyStop, type Block, type Button, type Mark, type RowBlock } from './blocks'
import { addReplyTarget } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-blocked-agent'
import { idsIn } from './draw-coordinator'
import type { ScopedActionTarget } from './draw-scoped'
import { askRowBlock } from './draw-scoped-ask'
import type { PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import { SECTION_GAP } from './paint-theme'
import type { ListedBlock, ProjectLead } from './project-block'
import type { PutAwayDraw, PutAwayPress, SettlingAway } from './put-away'

/** A waiting row of the project list, by its block, and the session it is from. */
export type ListedRow = { id: string; sessionKey: SessionKey }

/** The project list as a page last drew it, on any of its empty tabs. */
export type DrawnProjects = {
  /** The tab that drew it, or null before one did. */
  tab: ShownTab | null
  /** The projects as listed, whose order and form the next draw keeps once `isHeld`. */
  projects: readonly ListedProject[]
  /** Whether the first reads of the person's sessions are over, so the list holds still. */
  isHeld: boolean
  /** The row that waits in each project, also of one that shows only its name. */
  rows: readonly ListedRow[]
  /** The blocks the cursor can be on. */
  stops: readonly string[]
}

export const NO_PROJECTS: DrawnProjects = { tab: null, projects: [], isHeld: false, rows: [], stops: [] }

/** The person's projects as the page of one session draws them. */
export type ProjectRows = {
  /** Whether the tab shows the whole list, under its empty text. */
  isWhole: boolean
  /** Whether the list waits for the first reads, so it is sorted again as they end. */
  isReading: boolean
  blocks: Block[]
  /** Every block, button and waiting row here, so a press on one goes to the row's own session. */
  ids: ReadonlySet<string>
  /** When the questions arrived, which their ages count from. */
  times: number[]
  /** The put-away rows that their sessions no longer have. */
  gone: readonly string[]
  drawn: DrawnProjects
}

const leadOf = ({ name, owner, line }: ListedProject): ProjectLead => ({ name, owner, line })

/** Under an open question: that only its terminal can answer a dialog, the work it holds up, or its session's goal. */
const contextOf = ({ ask, goal }: ScopedAskRow): string | null =>
  ask.kind === 'dialog' ? SESSION_CARD_COPY.waitsInItsTerminal : (holdsUpLineOf(ask.holdsUp) ?? goal)

function askBlock(row: ScopedAskRow, o: PageRows): RowBlock {
  if (row.settled) return scopedSettledBlock(row, row.settled, o)
  const entry = o.lookup(row.sessionKey)
  addReplyTarget(o.replyTargets, row, entry)

  return askRowBlock(row, {
    ui: o.ui,
    isSelected: `scoped:${row.key}` === o.ui.selectedKey,
    actions: o.actions,
    entry,
    age: row.ask.kind === 'stop' ? null : o.clock.ageOf(row.ask.at),
    card: { source: null, isOwn: false, isPlainSource: true },
    opens: row.sessionKey,
    context: contextOf(row),
  })
}

const waitingBlock = (row: CardRow, o: PageRows): RowBlock =>
  row.is === 'ask' ? askBlock(row.row, o) : blockedAgentBlock(row.agent, null, null, o)

/** The same block built only to read, so none of its presses can run. */
const unpressedBlock = (row: CardRow, o: PageRows): RowBlock =>
  waitingBlock(row, { ...o, ui: { ...o.ui, selectedKey: null }, actions: new Map(), replyTargets: new Map() })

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
function putAwayBlock(row: CardRow, { row: { at }, canUndo }: SettlingAway, o: PageRows): RowBlock {
  const { kind, id, depth, title, age, mark } = unpressedBlock(row, o)
  const undoId = `${row.id} put-away undo`
  const undo = { ...button(undoId, PUT_AWAY_COPY.undo, 'normal'), runsOutAt: at + SETTLED_MS }
  if (canUndo) o.actions.set(undoId, putAwayTarget(undoId, row, 'undo', at))

  return {
    ...{ kind, id, depth, title, age },
    mark: mark && { ...mark, tone: 'muted', isRunning: false },
    isAgeHidden: true,
    feedback: null,
    settled: { label: PUT_AWAY_COPY.settled, markTint: null, at },
    isDim: false,
    isSelectable: false,
    isSelected: false,
    body: [],
    buttons: [canUndo ? undo : { ...undo, isSpent: true }],
    field: null,
  }
}

function rowOf(row: CardRow, putAway: PutAwayDraw, o: PageRows): RowBlock {
  const settling = putAway.settling.find(s => s.row.id === row.id && s.row.asked === askedBy(row))
  if (settling) return putAwayBlock(row, settling, o)
  const block = waitingBlock(row, o)

  return { ...block, buttons: [...block.buttons, ...notNowButtons(row, block, putAway, o.actions)] }
}

const RESTING_MARKS: Record<'working' | 'idle' | 'done', Mark | null> = {
  working: { text: '●', tone: 'working', isRunning: false },
  idle: null,
  done: { text: '✓', tone: 'muted', isRunning: false },
}

/** A project with no open question: its name, what it does now and its line. A press opens its page, or what waits in it. */
function listedBlock(project: ListedProject, pageKey: SessionKey, tab: ShownTab, o: PageRows): ListedBlock {
  const { state, row, opens, isOneLine, isQuiet, words, label } = project
  const id = `listed ${project.id}`
  const isRest = state === 'working' || state === 'idle' || state === 'done'
  const page = opens === null ? null : ({ is: 'open', key: opens } as const)
  const own = tab === 'overview' ? null : ({ is: 'status' } as const)

  return {
    kind: 'listed',
    id,
    ...leadOf(project),
    mark: isRest ? RESTING_MARKS[state] : row && unpressedBlock(row, o).mark,
    words: isOneLine ? null : words,
    isQuiet: isQuiet || opens === null,
    does: row ? { is: 'row', id: row.id } : opens === pageKey ? own : page,
    label,
    isSelected: id === o.ui.selectedKey,
  }
}

/**
 * The person's projects on empty `tab` of session `pageKey`'s page, out of `view`, which holds every session. `last` is
 * the list as it was last drawn, and `inUse` its rows that the person has open or has just pressed. It is sorted afresh as
 * the person comes to it, which `isOpening` says, and while `isReading`. With `isKeptOnly`, the tab has something of
 * its own, so only the rows in use stay.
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
    putAway: PutAwayDraw
  },
  rows: PageRows,
): ProjectRows {
  const { view, pageKey, tab, last, isOpening, isReading, inUse, isKeptOnly, putAway } = o
  const away: readonly PutAway[] = putAway.rows
  const isSorting = isOpening || isReading
  const list = projectList(view, pageKey, { last: last.projects, isSorting, inUse, putAway: away })
  const projects = isKeptOnly ? list.projects.filter(p => p.row && inUse.has(p.row.id)) : list.projects
  const blocks = projects.map((p, n): Block => {
    const isFirstOfGroup = n > 0 && projects[n - 1]?.isQuiet !== p.isQuiet
    const gap = isFirstOfGroup ? { gapAbove: SECTION_GAP } : {}
    const block = p.row && !p.isOneLine ? { ...rowOf(p.row, putAway, rows), lead: leadOf(p) } : null
    return { ...(block ?? listedBlock(p, pageKey, tab, rows)), ...gap }
  })
  const waiting = projects.flatMap(({ row }) => (row ? [{ id: row.id, sessionKey: sessionOf(row) }] : []))
  const asks = projects.flatMap(({ row }) => (row?.is === 'ask' && isOpenRow(row) ? [row.row.ask] : []))

  return {
    isWhole: !isKeptOnly && projects.length > 0,
    isReading: !isKeptOnly && isReading,
    blocks,
    ids: new Set([...blocks.flatMap(idsIn), ...waiting.map(r => r.id)]),
    times: asks.filter(ask => ask.kind !== 'stop').map(ask => ask.at),
    gone: list.gone,
    drawn: {
      tab,
      projects: isKeptOnly ? last.projects : list.projects,
      isHeld: isKeptOnly ? last.isHeld : !isReading,
      rows: waiting,
      stops: blocks.filter(isKeyStop).map(b => b.id),
    },
  }
}

/** A tab's blocks, then its projects: right under an empty tab's text, else after a rule. */
export function withProjects(blocks: Block[], projects: ProjectRows | null): Block[] {
  if (projects === null || projects.blocks.length === 0) return blocks
  const rule: Block[] = blocks.at(-1)?.kind === 'empty' ? [] : [{ kind: 'rule', id: 'rule projects', text: null }]

  return [...blocks, ...rule, ...projects.blocks]
}
