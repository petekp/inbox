import type { HomeKey } from './session-homes'
import type { SessionKey } from '../../core/domain/session-tree'
import { isLeadIn } from '../../core/view/coordinator-page'
import { firstUnsent, rowAfterClose } from '../../core/view/open-row'
import { namedIn } from '../../core/view/go-there'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { SameFinding } from '../../core/view/same-findings'
import { scopedRowKey, type ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isKeyStop } from './blocks'
import { drawAllScreen, isPassed, type ListScreen } from './draw-all'
import { drawCoordinatorRows } from './draw-coordinator'
import { drawProjectList, NO_PROJECTS, type DrawnProjects, type ListedRow } from './draw-project-list'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { withUnsentLines } from './draw-unsent'
import { scopedFoldsIn } from './fold-all'
import { NO_RESUME, resumeAfter, type DrawnResume } from './resume-all'
import { RowClock } from './row-clock'
import { ROW_INPUTS, type RowInputs } from './row-inputs'
import { scopedViewOf } from './scope'
import { isScopedUnsent, scopedWaits } from './scoped-waits'
import type { NewRowsButton, StillPage } from './still-all'

/** What a finished draw of a list showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  homes: ReadonlyMap<SessionKey, HomeKey>
  selectedKey: string | null
  /** The page's own row that is open by itself, once the page has its order. */
  heldOwnRow: string | null
  typing: string | null
  /** Its rows, or on a session's page those the cursor can go to when its row closes. */
  rowIds: readonly string[]
  foldIds: readonly string[]
  /** All's order, for its next draw to keep. */
  shownOrder: ShownOrder
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
  /** The list of projects on the page's empty tabs, as last drawn. */
  projects: DrawnProjects
  /** What All holds still from, or null on another list and before All shows its first page. */
  still: StillPage | null
  /** The button for the rows that wait to come onto All, or null. */
  newRows: NewRowsButton | null
}

export const NO_ROWS: DrawnRows = {
  homes: new Map(),
  selectedKey: null,
  heldOwnRow: null,
  typing: null,
  rowIds: [],
  foldIds: [],
  shownOrder: [],
  actions: new Map(),
  replyTargets: new Map(),
  resume: NO_RESUME,
  projects: NO_PROJECTS,
  still: null,
  newRows: null,
}

/**
 * The rows of a list, with what the list keeps of them once the draw has finished, and when to draw again. `read` is
 * what they were built from, which a later draw compares, or null once the list let go of it. `next` is the same with
 * the cursor, field and order these rows leave, which show the same rows again.
 */
export type RowsDraw = ScopedDrawResult & {
  view: ScopedView
  drawn: DrawnRows
  wakeAt: number | null
  read: RowsRead | null
}

type RowsRead = { inputs: RowInputs; next: RowInputs; isCursorOnRow: boolean; clock: RowClock }

/** The rows for `inputs` at `now`: `last` while all it was built from reads the same, whether or not a draw showed it. */
export function rowsFor(last: RowsDraw | null, inputs: RowInputs, now: number): RowsDraw {
  const read = last?.read ?? null
  return last !== null && read !== null && isBuiltFrom(read, inputs) && read.clock.readsSameAt(now)
    ? last
    : drawRows(ROW_INPUTS.keep(inputs), new RowClock(now))
}

/**
 * Whether rows built from `read` are those of `inputs`. Rows sorted afresh are the same when sorted afresh again. A
 * cursor on no row went by `lastRowIds`, so those must match too.
 */
function isBuiltFrom({ inputs: was, next, isCursorOnRow }: RowsRead, inputs: RowInputs): boolean {
  const isSortedAgain = was.isOpening && inputs.isOpening
  if (ROW_INPUTS.isSame({ ...next, isOpening: isSortedAgain }, inputs)) return true
  return ROW_INPUTS.isSame(was, inputs) && (isCursorOnRow || was.lastRowIds === inputs.lastRowIds)
}

const NO_SCOPED_ROWS = (): ScopedDrawResult => ({
  banners: [],
  blocks: [],
  actions: new Map(),
  replyTargets: new Map(),
  selectedKey: null,
})

/** Whether a press settled the listed row, which keeps its place until its time is over. */
const isSettling = ({ settled, putAway }: RowInputs, { id, sessionKey }: ListedRow): boolean =>
  putAway.settling.some(({ row }) => row.id === id) ||
  (settled.get(sessionKey) ?? []).some(({ row }) => `scoped:${sessionKey}/${row.id}` === id)

/** The rows session `pageKey`'s page draws of others: of the sessions it runs, then the list of projects. */
function drawPageRows(
  screen: ListScreen,
  pageKey: SessionKey,
  inputs: RowInputs,
  every: () => ScopedView,
): ScopedDrawResult {
  const { tab, hasRuns, projectsUse, lastProjects: last, isOpening, putAway, listUse, icons } = inputs
  const { selectedKey, clock, lookup } = screen
  const { firstReadsUntil } = inputs
  const isOnProject = selectedKey !== null && last.stops.includes(selectedKey)
  const cursor = isOnProject ? { hasOwnRow: true, ownRow: null } : {}
  const rowsOfRuns = hasRuns ? drawCoordinatorRows({ ...screen, ...cursor }, pageKey, tab) : NO_SCOPED_ROWS()
  const { under } = rowsOfRuns
  const rowsOnTab =
    tab === 'prs'
      ? (under?.prs ?? [])
      : [...(tab === 'needsYou' ? (under?.top ?? []) : []), ...Object.values(under?.groups ?? {}).flat()]
  const isReadingRuns = (under?.page.unreadSessions ?? 0) > 0
  const mayRunsHaveRows =
    (hasRuns && tab === 'overview') || rowsOnTab.length > 0 || under?.isMissingSome === true || isReadingRuns
  const isAsksEmpty = tab === 'needsYou' && projectsUse === 'all' && rowsOnTab.length === 0 && !isReadingRuns
  const runs =
    under && isAsksEmpty ? withUnsentLines({ ...rowsOfRuns, under }, screen.view, selectedKey, pageKey) : rowsOfRuns
  const isUnderMessage = projectsUse === 'under-message'
  const isKeptOnly = projectsUse !== 'all' || mayRunsHaveRows
  const isEveryRowKept = isUnderMessage && last.isUnderMessage
  const isUsed = (r: ListedRow) => r.id === selectedKey || r.id === inputs.typing || isSettling(inputs, r)
  const inUse = new Set(last.rows.filter(isUsed).map(r => r.id))
  const kept = isEveryRowKept ? new Set(last.rows.map(r => r.id)) : inUse
  const isNoneKept = isKeptOnly && ((last.tab !== tab && !isEveryRowKept) || kept.size === 0)
  if (projectsUse === 'none' || isNoneKept) return runs
  const { collapsedRows = new Set(), optionsShown = new Set(), typing = null, drafts } = screen
  const { pressErrors = new Map(), localResults = new Map(), namedBy } = screen
  const ui = { selectedKey, collapsedRows, optionsShown, pressErrors, localResults, typing, drafts, namedBy }
  const { actions, replyTargets } = runs
  const isReading = firstReadsUntil !== null && clock.of(now => now < firstReadsUntil)
  const projects = drawProjectList(
    {
      view: every(),
      pageKey,
      tab,
      last,
      isOpening,
      isReading,
      inUse,
      keptOnly: isKeptOnly ? kept : null,
      isUnderMessage,
      putAway,
      listUse,
      icons,
    },
    { ui, actions, replyTargets, lookup, clock },
  )
  const isCursorOnOne = selectedKey !== null && projects.drawn.stops.includes(selectedKey)

  return {
    ...runs,
    blocks: [...runs.blocks, ...projects.blocks],
    selectedKey: isCursorOnOne ? selectedKey : runs.selectedKey,
    projects,
  }
}

/**
 * The rows of a list. The cursor of a row that closed since the last finished draw goes to the row after it, past any
 * project or session on one line. It changes nothing, since Herdr can stop the draw.
 */
function drawRows(inputs: RowInputs, clock: RowClock): RowsDraw {
  const { listed, tree, scope, hasOwnRow, sessions, settled, followedKey, resumeAll, lastRowIds, rowless } = inputs
  const isTypedOn = ({ lower }: SameFinding) => inputs.typing === `scoped:${scopedRowKey(lower.sessionKey, lower.id)}`
  const same = inputs.same.filter(pair => !isTypedOn(pair))
  const held = { ...listed, tree, followedKey, same, rowless }
  const view = scopedViewOf(held, scope, settled)
  const lookup = (key: SessionKey) => sessions.get(key)
  const isShown = (id: string, r: LocalResult) =>
    r.state !== 'done' || inputs.resultsInUse.has(id) || clock.of(now => now - r.at < SETTLED_MS)
  const localResults = new Map([...inputs.localResults].filter(([id, r]) => isShown(id, r)))
  const namedBy = namedIn(tree)
  let everySession: ScopedView | null = null
  const every = () => (everySession ??= scopedViewOf(held, { kind: 'all' }, settled))
  const render = (selectedKey: string | null) => {
    const { collapsedRows, passing, optionsShown, expandedFolds, shownOrder, isOpening } = inputs
    const { pressErrors, typing, drafts } = inputs
    const { ownRow, heldOwnRow, broughtBack, still, pressedRows, placing, firstReadsUntil } = inputs
    const screen: ListScreen = {
      view,
      followedKey,
      resumeAll,
      selectedKey,
      collapsedRows,
      passing,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening,
      hasOwnRow,
      ownRow,
      heldOwnRow,
      broughtBack,
      pressErrors,
      localResults,
      typing,
      drafts,
      clock,
      lookup,
      sessions,
      still,
      pressedRows,
      placing,
      firstReadsUntil,
      namedBy,
    }

    return scope.kind === 'fleet' ? drawPageRows(screen, scope.rootKey, inputs, every) : drawAllScreen(screen)
  }
  const projectIdsOf = ({ projects }: ScopedDrawResult) => projects?.drawn.stops ?? []
  const rowIdsOf = (result: ScopedDrawResult) =>
    result.under
      ? [...result.under.rowIdsByTab.flat(), ...projectIdsOf(result)]
      : result.blocks.filter(isKeyStop).map(b => b.id)
  /**
   * The rows the cursor can go to when its row closes: on a session's page, those of the same tab, and none from a row
   * in the list of projects, so that no other project's opens by itself.
   */
  const nearRowIds = (result: ScopedDrawResult) => {
    const isWithCursor = (ids: string[]) => result.selectedKey !== null && ids.includes(result.selectedKey)
    const alone = projectIdsOf(result).map(id => [id])
    return [...alone, ...(result.under?.rowIdsByTab ?? [])].find(isWithCursor) ?? rowIdsOf(result)
  }
  const { selectedKey } = inputs
  const first = render(selectedKey)
  const rowIds = rowIdsOf(first)
  const workIds = new Set(first.blocks.filter(b => b.kind === 'work').map(b => b.id))
  const isDrawn = selectedKey !== null && rowIds.includes(selectedKey)
  const isGone = selectedKey !== null && !isDrawn && lastRowIds.includes(selectedKey)
  const isRun = scope.kind === 'all'
  // All's own draw goes on to the next row, which it picks from the hidden ones too.
  const goneKey = (isGone || isPassed(inputs)) && !isRun ? selectedKey : null
  const keyAfter = (gone: string) => {
    const { collapsedRows, pressErrors } = inputs
    const waits = scopedWaits(lastRowIds, { view: first.still?.view ?? view, lookup, collapsedRows, pressErrors })
    return rowAfterClose(
      waits.map(r => ({ ...r, isWaiting: rowIds.includes(r.id) && !workIds.has(r.id) })),
      gone,
    )
  }
  /** The row whose message failed since the last draw, which opens again when no row is open. */
  const backKey = () => {
    const { tab, isOpening, collapsedRows, pressErrors } = inputs
    if (selectedKey !== null || first.selectedKey !== null || isOpening || hasOwnRow) return null
    const tabIndex = tab === 'needsYou' ? 0 : tab === 'findings' ? 1 : -1
    const runIds = first.under ? (first.under.rowIdsByTab[tabIndex] ?? []) : []
    const shownIds = scope.kind === 'fleet' ? [...runIds, ...projectIdsOf(first)] : rowIds
    const rows = { view: first.projects ? every() : (first.still?.view ?? view), lookup, collapsedRows, pressErrors }

    return firstUnsent(scopedWaits(shownIds, rows), lastRowIds, isScopedUnsent(rows))
  }
  /** The row after `gone`, or null when a row of the page's own comes before it. */
  const drawnAfter = (gone: string) => {
    const after = keyAfter(gone)
    const isOwnNext = hasOwnRow && isLeadIn(inputs.shownOrder, gone) && !isLeadIn(inputs.shownOrder, after ?? '')

    return isOwnNext ? null : after
  }
  const nextKey = goneKey === null ? (selectedKey ?? backKey()) : drawnAfter(goneKey)
  const result = nextKey === selectedKey && goneKey === null ? first : render(nextKey)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt: resumeWakeAt } = resumeAfter(resumeAll, offered, isResultShown, clock)
  const readsWakeAt = result.isReading || result.projects?.isReading ? inputs.firstReadsUntil : null
  const leavesAt = result.projects?.drawn.projects.some(p => p.hasLeft) ? inputs.listUse.quietAt : null
  const wakes = [resumeWakeAt, readsWakeAt, leavesAt, ...inputs.putAway.settling.map(s => s.wakeAt)].filter(
    at => at !== null,
  )
  const wakeAt = wakes.length > 0 ? Math.min(...wakes) : null
  const hasPageOrder = (result.under?.page.order ?? []).length > 0
  const drawn = {
    homes: new Map([...inputs.sessions].map(([key, session]) => [key, session.homeKey])),
    selectedKey: result.selectedKey ?? (isGone || !isRun ? null : nextKey),
    heldOwnRow: hasPageOrder && result.selectedKey === null ? inputs.ownRow : null,
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: nearRowIds(result),
    foldIds: scopedFoldsIn(result.blocks),
    shownOrder: result.order ?? result.under?.page.order ?? inputs.shownOrder,
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
    projects: result.projects?.drawn ?? (inputs.isOpening ? NO_PROJECTS : inputs.lastProjects),
    still: result.still ?? null,
    newRows: result.newRows ?? null,
  }

  const isCursorOnRow = selectedKey === null || isDrawn
  const { shownOrder, typing } = drawn
  const isHeld = scope.kind === 'all' ? shownOrder.length > 0 : drawn.projects.isHeld
  const next = {
    ...inputs,
    selectedKey: drawn.selectedKey,
    heldOwnRow: drawn.heldOwnRow,
    typing,
    shownOrder,
    isOpening: false,
    lastProjects: drawn.projects,
    still: drawn.still,
    pressedRows: result.pressedRows ?? inputs.pressedRows,
    placing: null,
    firstReadsUntil: isHeld ? null : inputs.firstReadsUntil,
  }

  return { ...result, view, drawn, wakeAt, read: { inputs, next, isCursorOnRow, clock } }
}
