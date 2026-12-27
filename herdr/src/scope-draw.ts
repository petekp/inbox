import type { HomeKey } from './session-homes'
import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isKeyStop } from './blocks'
import { drawAllScreen, type ListScreen } from './draw-all'
import { drawCoordinatorRows } from './draw-coordinator'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { scopedFoldsIn } from './fold-all'
import { NO_RESUME, resumeAfter, type DrawnResume } from './resume-all'
import { RowClock } from './row-clock'
import { ROW_INPUTS, type RowInputs } from './row-inputs'
import { scopedViewOf } from './scope'

/** What a finished draw of a list showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  homes: ReadonlyMap<SessionKey, HomeKey>
  selectedKey: string | null
  typing: string | null
  /** Its rows, or on a coordinator's page those of the tab the cursor is on. */
  rowIds: readonly string[]
  foldIds: readonly string[]
  /** All's order, for its next draw to keep. */
  shownOrder: ShownOrder
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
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

/**
 * The rows of a list. The cursor of a row that closed since the last finished draw goes to the row after it, past any
 * session's header. It changes nothing, since Herdr can stop the draw.
 */
function drawRows(inputs: RowInputs, clock: RowClock): RowsDraw {
  const { listed, tree, scope, tab, hasOwnRow, sessions, settled, followedKey, resumeAll, lastRowIds } = inputs
  const view = scopedViewOf({ ...listed, tree, followedKey }, scope, settled)
  const lookup = (key: SessionKey) => sessions.get(key)
  const isShown = (r: LocalResult) => r.state !== 'done' || clock.of(now => now - r.at < SETTLED_MS)
  const localResults = new Map([...inputs.localResults].filter(([, r]) => isShown(r)))
  const render = (selectedKey: string | null) => {
    const { collapsedRows, optionsShown, expandedFolds, shownOrder, isOpening, pressErrors, typing, drafts } = inputs
    const { broughtBack } = inputs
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
    }

    return scope.kind === 'fleet' ? drawCoordinatorRows(screen, scope.rootKey, tab) : drawAllScreen(screen)
  }
  const rowIdsOf = (result: ScopedDrawResult) =>
    result.under?.rowIdsByTab.flat() ?? result.blocks.filter(isKeyStop).map(b => b.id)
  /** The rows the cursor can go to when its row closes: on a coordinator's page, those of the same tab. */
  const nearRowIds = (result: ScopedDrawResult) => {
    const isWithCursor = (tab: string[]) => result.selectedKey !== null && tab.includes(result.selectedKey)
    return result.under?.rowIdsByTab.find(isWithCursor) ?? rowIdsOf(result)
  }
  const { selectedKey } = inputs
  const first = render(selectedKey)
  const rowIds = rowIdsOf(first)
  const headerIds = new Set(first.blocks.filter(b => b.kind === 'card').map(b => b.id))
  const isDrawn = selectedKey !== null && rowIds.includes(selectedKey)
  const goneKey = selectedKey !== null && !isDrawn && lastRowIds.includes(selectedKey) ? selectedKey : null
  const keyAfter = (gone: string) =>
    rowAfterClose(
      lastRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) && !headerIds.has(id) })),
      gone,
    )
  const nextKey = goneKey === null ? selectedKey : keyAfter(goneKey)
  const result = goneKey === null ? first : render(nextKey)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt } = resumeAfter(resumeAll.press, offered, isResultShown, clock)
  const drawn = {
    homes: new Map([...inputs.sessions].map(([key, session]) => [key, session.homeKey])),
    selectedKey: result.selectedKey ?? (result.under ? null : nextKey),
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: nearRowIds(result),
    foldIds: scopedFoldsIn(result.blocks),
    shownOrder: result.order ?? result.under?.order ?? inputs.shownOrder,
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
  }

  const isCursorOnRow = selectedKey === null || isDrawn
  const { shownOrder, typing } = drawn
  const next = { ...inputs, selectedKey: drawn.selectedKey, typing, shownOrder, isOpening: false }

  return { ...result, view, drawn, wakeAt, read: { inputs, next, isCursorOnRow, clock } }
}
