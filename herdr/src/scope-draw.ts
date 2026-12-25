import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { CardFolds, ShownOrder } from '../../core/view/scoped-cards'
import type { ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isSelectableRow } from './blocks'
import { drawAllScreen, type ListScreen } from './draw-all'
import { drawCoordinatorRows } from './draw-coordinator'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { cardKeysOf } from './draw-cards'
import { scopedFoldsIn } from './fold-all'
import { NO_RESUME, resumeAfter, type DrawnResume } from './resume-all'
import { RowClock } from './row-clock'
import { ROW_INPUTS, type RowInputs } from './row-inputs'
import { scopedViewOf } from './scope'

/** What a finished draw of a list showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  selectedKey: string | null
  typing: string | null
  /** Its rows, or on a coordinator's page those of the tab the cursor is on. */
  rowIds: readonly string[]
  /** `rowIds` with the rows All's folded cards hide, each in its place. */
  everyRowId: readonly string[]
  foldIds: readonly string[]
  /** All's folds and order, for its next draw to keep, and the card each of its rows is in, folded or not. */
  cardFolds: CardFolds
  shownOrder: ShownOrder
  cardKeys: ReadonlyMap<string, SessionKey>
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
}

export const NO_ROWS: DrawnRows = {
  selectedKey: null,
  typing: null,
  rowIds: [],
  everyRowId: [],
  foldIds: [],
  cardFolds: new Map(),
  shownOrder: [],
  cardKeys: new Map(),
  actions: new Map(),
  replyTargets: new Map(),
  resume: NO_RESUME,
}

/**
 * The rows of a list, with what the list keeps of them once the draw has finished, and when to draw again. `read` is
 * what they were built from, which a later draw compares. `next` is the same with the cursor, field, folds and order
 * these rows leave, which show the same rows again.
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

/** Whether rows built from `read` are those of `inputs`. A cursor on no row went by `lastRowIds`, so those must match too. */
function isBuiltFrom({ inputs: was, next, isCursorOnRow }: RowsDraw['read'], inputs: RowInputs): boolean {
  if (ROW_INPUTS.isSame(next, inputs)) return true
  return ROW_INPUTS.isSame(was, inputs) && (isCursorOnRow || was.lastRowIds === inputs.lastRowIds)
}

/**
 * The rows of a list. The cursor of a row that closed since the last finished draw goes to the row after it, or to the
 * first row when its card was folded. It changes nothing, since Herdr can stop the draw.
 */
function drawRows(inputs: RowInputs, clock: RowClock): RowsDraw {
  const { listed, tree, scope, tab, hasOwnRow, sessions, followedKey, resumeAll, lastRowIds } = inputs
  const view = scopedViewOf({ ...listed, tree, followedKey }, scope)
  const lookup = (key: SessionKey) => sessions.get(key)
  const isShown = (r: LocalResult) => r.state !== 'done' || clock.of(now => now - r.at < SETTLED_MS)
  const localResults = new Map([...inputs.localResults].filter(([, r]) => isShown(r)))
  const render = (selectedKey: string | null) => {
    const { collapsedRows, expandedFolds, cardFolds, shownOrder, isOpening, pressErrors, typing, drafts } = inputs
    const screen: ListScreen = {
      view,
      followedKey,
      resumeAll,
      selectedKey,
      collapsedRows,
      expandedFolds,
      cardFolds,
      shownOrder,
      isOpening,
      hasOwnRow,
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
    result.under?.rowIdsByTab.flat() ?? result.blocks.filter(isSelectableRow).map(b => b.id)
  /** The rows the cursor can go to when its row closes: on a coordinator's page, those of the same tab. */
  const nearRowIds = (result: ScopedDrawResult) => {
    const isWithCursor = (tab: string[]) => result.selectedKey !== null && tab.includes(result.selectedKey)
    return result.under?.rowIdsByTab.find(isWithCursor) ?? rowIdsOf(result)
  }
  const first = render(inputs.selectedKey)
  const rowIds = rowIdsOf(first)
  const cardKeys: DrawnRows['cardKeys'] = first.page ? cardKeysOf(first.page) : new Map()
  const { selectedKey } = inputs
  const isDrawnOrFolded = selectedKey !== null && (rowIds.includes(selectedKey) || cardKeys.has(selectedKey))
  const goneKey = selectedKey !== null && !isDrawnOrFolded && lastRowIds.includes(selectedKey) ? selectedKey : null
  const keyAfter = (gone: string) =>
    rowAfterClose(
      lastRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
      gone,
    )
  const result = goneKey === null ? first : render(keyAfter(goneKey))
  const shownIds = nearRowIds(result)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt } = resumeAfter(resumeAll.press, offered, isResultShown, clock)
  const drawn = {
    selectedKey: result.selectedKey ?? (isDrawnOrFolded ? selectedKey : null),
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: shownIds,
    everyRowId: result.everyRowId ?? shownIds,
    foldIds: scopedFoldsIn(result.blocks),
    cardFolds: result.page?.folds ?? inputs.cardFolds,
    shownOrder: (result.page ?? result.under)?.order ?? inputs.shownOrder,
    cardKeys,
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
  }

  const isCursorOnRow = selectedKey === null || isDrawnOrFolded
  const { cardFolds, shownOrder, typing } = drawn
  const next = { ...inputs, selectedKey: drawn.selectedKey, typing, cardFolds, shownOrder, isOpening: false }

  return { ...result, view, drawn, wakeAt, read: { inputs, next, isCursorOnRow, clock } }
}
