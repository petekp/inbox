import type { HomeKey } from './session-homes'
import type { SessionKey } from '../../core/domain/session-tree'
import { firstUnsent, rowAfterClose } from '../../core/view/open-row'
import { namedIn } from '../../core/view/go-there'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { SameFinding } from '../../core/view/same-findings'
import { scopedRowKey, type ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isKeyStop } from './blocks'
import { drawAllScreen, type ListScreen } from './draw-all'
import { drawCoordinatorRows } from './draw-coordinator'
import { drawNextRow, type DrawnNext, type NextByTab } from './draw-next-row'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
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
  typing: string | null
  /** Its rows, or on a session's page those the cursor can go to when its row closes. */
  rowIds: readonly string[]
  foldIds: readonly string[]
  /** All's order, for its next draw to keep. */
  shownOrder: ShownOrder
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
  /** The next session's row on each empty tab, as last drawn. */
  nextByTab: NextByTab
  /** What All holds still from, or null on another list and before All shows its first page. */
  still: StillPage | null
  /** The button for the rows that wait to come onto All, or null. */
  newRows: NewRowsButton | null
}

export const NO_ROWS: DrawnRows = {
  homes: new Map(),
  selectedKey: null,
  typing: null,
  rowIds: [],
  foldIds: [],
  shownOrder: [],
  actions: new Map(),
  replyTargets: new Map(),
  resume: NO_RESUME,
  nextByTab: {},
  still: null,
  newRows: null,
}

/**
 * The rows of a list, with what the list keeps of them once the draw has finished, and when to draw again. `read` is
 * what they were built from, which a later draw compares. `next` is the same with the cursor, field and order these
 * rows leave, which show the same rows again.
 */
export type RowsDraw = ScopedDrawResult & {
  view: ScopedView
  drawn: DrawnRows
  wakeAt: number | null
  read: { inputs: RowInputs; next: RowInputs; isCursorOnRow: boolean; clock: RowClock }
}

/** The rows for `inputs` at `now`: `last` while all it was built from reads the same, whether or not a draw showed it. */
export function rowsFor(last: RowsDraw | null, inputs: RowInputs, now: number): RowsDraw {
  return last !== null && isBuiltFrom(last.read, inputs) && last.read.clock.readsSameAt(now)
    ? last
    : drawRows(ROW_INPUTS.keep(inputs), new RowClock(now))
}

/**
 * Whether rows built from `read` are those of `inputs`. Rows sorted afresh are the same when sorted afresh again. A
 * cursor on no row went by `lastRowIds`, so those must match too.
 */
function isBuiltFrom({ inputs: was, next, isCursorOnRow }: RowsDraw['read'], inputs: RowInputs): boolean {
  const isSortedAgain = was.isOpening && inputs.isOpening
  if (ROW_INPUTS.isSame({ ...next, isOpening: isSortedAgain }, inputs)) return true
  return ROW_INPUTS.isSame(was, inputs) && (isCursorOnRow || was.lastRowIds === inputs.lastRowIds)
}

const NO_SCOPED_ROWS = (): ScopedDrawResult => ({
  tabs: [],
  banners: [],
  blocks: [],
  actions: new Map(),
  replyTargets: new Map(),
  selectedKey: null,
})

/** Whether a press settled row `next`, which keeps its place until its time is over. */
const isSettling = ({ settled }: RowInputs, { id, sessionKey }: DrawnNext): boolean =>
  (settled.get(sessionKey) ?? []).some(({ row }) => `scoped:${sessionKey}/${row.id}` === id)

/**
 * The next row of each tab after a draw of `inputs` that showed `drawn`. As the person comes to the page, the other
 * tab forgets its row, unless a press on it is still settling, so that it picks again.
 */
function nextByTabAfter(inputs: RowInputs, drawn: DrawnNext | null): NextByTab {
  const { tab, lastNextByTab, isOpening } = inputs
  const isRemembered = (next: DrawnNext | undefined) => next !== undefined && (!isOpening || isSettling(inputs, next))
  const { needsYou, findings } = lastNextByTab
  const after = {
    ...(isRemembered(needsYou) && { needsYou }),
    ...(isRemembered(findings) && { findings }),
  }
  if (tab !== 'needsYou' && tab !== 'findings') return after
  const { [tab]: _, ...others } = after

  return drawn === null ? others : { ...others, [tab]: drawn }
}

/** The rows session `pageKey`'s page draws of others: of the sessions it runs, then of the next one that needs the person. */
function drawPageRows(
  screen: ListScreen,
  pageKey: SessionKey,
  inputs: RowInputs,
  every: () => ScopedView,
): ScopedDrawResult {
  const { tab, hasRuns, nextUse, lastNextByTab, isOpening, sessions, wasTabUsed, putAway } = inputs
  const { selectedKey, clock, lookup } = screen
  const isNextTab = tab === 'needsYou' || tab === 'findings'
  const lastNext = isNextTab ? (lastNextByTab[tab] ?? null) : null
  const isOnNext = lastNext !== null && selectedKey === lastNext.id
  const runs = hasRuns
    ? drawCoordinatorRows({ ...screen, hasOwnRow: screen.hasOwnRow || isOnNext }, pageKey, tab)
    : NO_SCOPED_ROWS()
  if (nextUse === 'none' || !isNextTab) return runs
  const { under } = runs
  const topOnTab = tab === 'needsYou' ? (under?.top ?? []) : []
  const rowsOnTab = [...topOnTab, ...Object.values(under?.groups ?? {}).flat()]
  const mayRunsHaveRows = rowsOnTab.length > 0 || under?.isMissingSome === true || (under?.page.unreadSessions ?? 0) > 0
  const isKeptOnly = nextUse === 'kept' || mayRunsHaveRows
  const isSettlingNow = (next: DrawnNext) => isSettling(inputs, next) || putAway.settling?.row.id === next.id
  const isInUse = lastNext !== null && (isOnNext || isSettlingNow(lastNext))
  if (isKeptOnly && !isInUse) return runs
  const isKept = isInUse || (!isOpening && lastNext?.isEarly === false)
  const kept = lastNext !== null && isKept ? { ...lastNext, isInUse } : null
  const { collapsedRows = new Set(), optionsShown = new Set(), typing = null, drafts } = screen
  const { pressErrors = new Map(), localResults = new Map() } = screen
  const next = drawNextRow({ view: every(), pageKey, tab, kept, isKeptOnly, wasTabUsed, putAway }, sessions, {
    ui: {
      selectedKey,
      collapsedRows,
      optionsShown,
      pressErrors,
      localResults,
      typing,
      drafts,
      namedBy: screen.namedBy,
    },
    actions: runs.actions,
    replyTargets: runs.replyTargets,
    lookup,
    clock,
  })
  const isCursorOnIt = next.isOpenRow && next.row?.id === selectedKey

  return {
    ...runs,
    blocks: [...runs.blocks, ...next.blocks],
    selectedKey: isCursorOnIt ? selectedKey : runs.selectedKey,
    next,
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
  const isShown = (r: LocalResult) => r.state !== 'done' || clock.of(now => now - r.at < SETTLED_MS)
  const localResults = new Map([...inputs.localResults].filter(([, r]) => isShown(r)))
  const namedBy = namedIn(tree)
  let everySession: ScopedView | null = null
  const every = () => (everySession ??= scopedViewOf(held, { kind: 'all' }, settled))
  const render = (selectedKey: string | null) => {
    const { collapsedRows, optionsShown, expandedFolds, shownOrder, isOpening, pressErrors, typing, drafts } = inputs
    const { broughtBack, still, pressedRows, placing, firstReadsUntil } = inputs
    const screen: ListScreen = {
      view,
      followedKey,
      resumeAll,
      selectedKey,
      collapsedRows,
      optionsShown,
      expandedFolds,
      shownOrder,
      isOpening,
      hasOwnRow,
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
  const nextIdsOf = ({ next }: ScopedDrawResult) => (next?.row && next.isOpenRow ? [next.row.id] : [])
  const rowIdsOf = (result: ScopedDrawResult) =>
    result.under
      ? [...result.under.rowIdsByTab.flat(), ...nextIdsOf(result)]
      : result.blocks.filter(isKeyStop).map(b => b.id)
  /**
   * The rows the cursor can go to when its row closes: on a session's page, those of the same tab, and none from the
   * next session's row, so that the one that takes its place does not open by itself.
   */
  const nearRowIds = (result: ScopedDrawResult) => {
    const isWithCursor = (ids: string[]) => result.selectedKey !== null && ids.includes(result.selectedKey)
    return [...(result.under?.rowIdsByTab ?? []), nextIdsOf(result)].find(isWithCursor) ?? rowIdsOf(result)
  }
  const { selectedKey } = inputs
  const first = render(selectedKey)
  const rowIds = rowIdsOf(first)
  const workIds = new Set(first.blocks.filter(b => b.kind === 'work').map(b => b.id))
  const isDrawn = selectedKey !== null && rowIds.includes(selectedKey)
  const goneKey = selectedKey !== null && !isDrawn && lastRowIds.includes(selectedKey) ? selectedKey : null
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
    const shownIds = first.under ? (first.under.rowIdsByTab[tabIndex] ?? []) : rowIds
    const rows = { view: first.still?.view ?? view, lookup, collapsedRows, pressErrors }

    return firstUnsent(scopedWaits(shownIds, rows), lastRowIds, isScopedUnsent(rows))
  }
  const nextKey = goneKey === null ? (selectedKey ?? backKey()) : keyAfter(goneKey)
  const result = nextKey === selectedKey && goneKey === null ? first : render(nextKey)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt: resumeWakeAt } = resumeAfter(resumeAll.press, offered, isResultShown, clock)
  const putAwayWakeAt = inputs.putAway.settling?.wakeAt ?? null
  const readsWakeAt = result.isReading ? inputs.firstReadsUntil : null
  const wakes = [resumeWakeAt, readsWakeAt, putAwayWakeAt].filter(at => at !== null)
  const wakeAt = wakes.length > 0 ? Math.min(...wakes) : null
  const drawn = {
    homes: new Map([...inputs.sessions].map(([key, session]) => [key, session.homeKey])),
    selectedKey: result.selectedKey ?? (scope.kind === 'fleet' ? null : nextKey),
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: nearRowIds(result),
    foldIds: scopedFoldsIn(result.blocks),
    shownOrder: result.order ?? result.under?.page.order ?? inputs.shownOrder,
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
    nextByTab: scope.kind === 'fleet' ? nextByTabAfter(inputs, result.next?.row ?? null) : {},
    still: result.still ?? null,
    newRows: result.newRows ?? null,
  }

  const isCursorOnRow = selectedKey === null || isDrawn
  const { shownOrder, typing } = drawn
  const next = {
    ...inputs,
    selectedKey: drawn.selectedKey,
    typing,
    shownOrder,
    isOpening: false,
    lastNextByTab: drawn.nextByTab,
    still: drawn.still,
    pressedRows: result.pressedRows ?? inputs.pressedRows,
    placing: null,
    firstReadsUntil: shownOrder.length > 0 ? null : inputs.firstReadsUntil,
  }

  return { ...result, view, drawn, wakeAt, read: { inputs, next, isCursorOnRow, clock } }
}
