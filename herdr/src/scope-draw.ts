import type { SessionKey } from '../../core/domain/session-tree'
import { rowAfterClose } from '../../core/view/action-plan'
import type { ScopedView } from '../../core/view/scoped-view'
import { SETTLED_MS } from '../../core/view/timing'
import type { LocalResult } from '../../types'
import { isSelectableRow } from './blocks'
import { drawAllScreen } from './draw-all'
import type { ScopedActionTarget, ScopedDrawResult, ScopedReplyTarget } from './draw-scoped'
import { scopedFoldsIn } from './fold-all'
import { NO_RESUME, resumeAfter, type DrawnResume } from './resume-all'
import { RowClock } from './row-clock'
import { ROW_INPUTS, type RowInputs } from './row-inputs'
import { scopedViewOf } from './scope'

/** What a finished draw of a list showed: its cursor, its open field, and what its presses and keys act on. */
export type DrawnRows = {
  selectedKey: string | null
  typing: string | null
  rowIds: readonly string[]
  foldIds: readonly string[]
  actions: ReadonlyMap<string, ScopedActionTarget>
  replyTargets: ReadonlyMap<string, ScopedReplyTarget>
  resume: DrawnResume
}

export const NO_ROWS: DrawnRows = {
  selectedKey: null,
  typing: null,
  rowIds: [],
  foldIds: [],
  actions: new Map(),
  replyTargets: new Map(),
  resume: NO_RESUME,
}

/**
 * The rows of a list, with what the list keeps of them once the draw has finished, and when to draw again. `read` is
 * what they were built from, which a later draw compares, or null when they must be built again.
 */
export type RowsDraw = ScopedDrawResult & {
  view: ScopedView
  drawn: DrawnRows
  wakeAt: number | null
  read: { inputs: RowInputs; clock: RowClock } | null
}

/** The rows for `inputs` at `now`: those of the last finished draw while all they were built from reads the same. */
export function rowsFor(last: RowsDraw | null, inputs: RowInputs, now: number): RowsDraw {
  const read = last?.read
  const isSame = read != null && ROW_INPUTS.isSame(read.inputs, inputs) && read.clock.readsSameAt(now)

  return last !== null && isSame ? last : drawRows(ROW_INPUTS.keep(inputs), new RowClock(now))
}

/**
 * The rows of a list. The cursor of a row that closed since the last finished draw goes to the row after it. It changes
 * nothing, since Herdr can stop the draw.
 */
function drawRows(inputs: RowInputs, clock: RowClock): RowsDraw {
  const { listed, tree, scope, sessions, followedKey, resumeAll, lastRowIds } = inputs
  const view = scopedViewOf({ ...listed, tree, followedKey }, scope)
  const lookup = (key: SessionKey) => sessions.get(key)
  const isShown = (r: LocalResult) => r.state !== 'done' || clock.of(now => now - r.at < SETTLED_MS)
  const localResults = new Map([...inputs.localResults].filter(([, r]) => isShown(r)))
  const render = (selectedKey: string | null) => {
    const { collapsedRows, expandedFolds, pressErrors, typing, drafts } = inputs
    return drawAllScreen({
      view,
      followedKey,
      resumeAll,
      selectedKey,
      collapsedRows,
      expandedFolds,
      pressErrors,
      localResults,
      typing,
      drafts,
      clock,
      lookup,
    })
  }
  const rowIdsOf = (result: ScopedDrawResult) => result.blocks.filter(isSelectableRow).map(b => b.id)
  const first = render(inputs.selectedKey)
  const rowIds = rowIdsOf(first)
  const goneKey =
    inputs.selectedKey !== null && !rowIds.includes(inputs.selectedKey) && lastRowIds.includes(inputs.selectedKey)
      ? inputs.selectedKey
      : null
  const nextKey =
    goneKey === null
      ? inputs.selectedKey
      : rowAfterClose(
          lastRowIds.map(id => ({ id, isWaiting: rowIds.includes(id) })),
          goneKey,
        )
  const result = goneKey === null ? first : render(nextKey)
  const { offered = null, isResultShown = false } = result.resumeAll ?? {}
  const { resume, wakeAt } = resumeAfter(resumeAll.press, offered, isResultShown, clock)
  const drawn = {
    selectedKey: result.selectedKey ?? nextKey,
    typing: inputs.typing !== null && result.replyTargets.has(inputs.typing) ? inputs.typing : null,
    rowIds: goneKey === null ? rowIds : rowIdsOf(result),
    foldIds: scopedFoldsIn(result.blocks),
    actions: result.actions,
    replyTargets: result.replyTargets,
    resume,
  }

  const isCursorOnRow = inputs.selectedKey === null || rowIds.includes(inputs.selectedKey)

  return { ...result, view, drawn, wakeAt, read: isCursorOnRow ? { inputs, clock } : null }
}
