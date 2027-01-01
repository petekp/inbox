import type { SessionKey } from '../../core/domain/session-tree'
import { UNDO_KEY } from '../../core/view/help'
import { feedbackTone, rowFeedbackText } from '../../core/view/feedback'
import { rowMark, settledLabel } from '../../core/view/rows'
import { settledRowsOf, type SettledRow } from '../../core/view/scoped-settled'
import type { ScopedAskRow, ScopedFindingRow } from '../../core/view/scoped-view'
import { NO_HOLDS } from '../../core/view/timing'
import type { ViewAt } from './inbox-projection'
import type { PageVisit } from './page-visits'
import { toneColor } from './row-view'
import { askRowToInboxRow, findingRowToInboxRow, makeScopedButton, type ScopedRow } from './scoped-actions'
import type { ScopedActionTarget } from './scoped-targets'
import { spentUndoButton } from './spent-undo'

/** The rows a press settled, by session, for the sessions that have any. */
export type SettledBySession = ReadonlyMap<SessionKey, readonly SettledRow[]>

/** What a read of a session keeps, so a page can tell which of its settled rows stay. */
export type SettledSource = {
  /** Whether a row of it had just settled or was on its way to its agent at the read. */
  hasSettled: boolean
  viewAt: ViewAt
  /** How far the session's clock was ahead of this helper's. */
  aheadBy: number
}

/**
 * The settled rows that keep their place on the page of `visit`. The view of each row's own session says which stay and
 * for how long, built as that session's page builds it.
 */
export function settledOn(
  sources: ReadonlyMap<SessionKey, SettledSource>,
  visit: PageVisit | null,
  now: number,
): SettledBySession {
  if (visit === null) return new Map()
  const { since, listInput, settledIn } = visit
  const settled = new Map(
    [...sources].flatMap(([key, { hasSettled, viewAt, aheadBy }]): [SessionKey, SettledRow[]][] => {
      if (!hasSettled && !settledIn.has(key)) return []
      const input = listInput && { ...listInput, since: listInput.since + aheadBy, last: listInput.last + aheadBy }
      const holds = { ...NO_HOLDS, shownSince: since + aheadBy, listInput: input }
      const rows = settledRowsOf(viewAt(now + aheadBy, holds))
      return rows.length > 0 ? [[key, rows]] : []
    }),
  )
  visit.settledIn = new Set(settled.keys())

  return settled
}

type RowOptions = NonNullable<Parameters<typeof findingRowToInboxRow>[4]>

/** `shown` as its session's own page draws it once a press settled it: what the press did, and its Undo or Cancel. */
function withUndo(
  shown: ScopedRow,
  { settled: { row, state, undoWhen }, sessionKey, host }: Settled<ScopedAskRow | ScopedFindingRow>,
  catalogId: string,
  actions: Map<string, ScopedActionTarget>,
  { scopeId = catalogId, readOnly, expectedDigest }: RowOptions,
): ScopedRow {
  const button = () =>
    makeScopedButton({
      ...{ scopeId, sessionKey, catalogId, readOnly, expectedDigest, actions },
      rowId: row.id,
      drawnRow: shown.id,
      version: shown.version,
      rowVersion: null,
      drawnAt: row.at ?? 0,
      isRemote: host !== '' && host !== 'local',
      press: { action: 'undo', id: row.id },
      checks: [...undoWhen],
      label: state.undoLabel,
      emphasis: 'normal',
      hotkey: UNDO_KEY,
      command: 'undo',
    })
  const spent = state.keepsUndoSpace ? [spentUndoButton(`spent ${shown.id}`, state.undoLabel)] : []
  const undo = state.canUndo ? [button()] : spent
  const mark = rowMark(row)

  return {
    ...shown,
    state: 'settled',
    hasTree: false,
    feedback: rowFeedbackText(row, 'codex') ?? settledLabel(state),
    feedbackTone: feedbackTone(row.feedback),
    mark: mark?.text ?? '',
    markTone: mark?.tone ?? '',
    markColor: toneColor(mark?.tone ?? null),
    age: '',
    waiting: false,
    running: mark?.isRunning ?? false,
    actions: undo,
    shownActions: undo,
    allActions: undo,
    options: [],
    allOptions: [],
  }
}

type Settled<R> = R & { settled: SettledRow }
const isSettled = <R extends ScopedAskRow | ScopedFindingRow>(row: R): row is Settled<R> => row.settled !== undefined

/** `askRowToInboxRow`, for a row that a press settled too. */
export const drawnAskRow: typeof askRowToInboxRow = (row, catalogId, actions, now, opts = {}) =>
  isSettled(row)
    ? withUndo(
        askRowToInboxRow(row, catalogId, new Map(), now, { ...opts, points: undefined }),
        row,
        catalogId,
        actions,
        opts,
      )
    : askRowToInboxRow(row, catalogId, actions, now, opts)

/** `findingRowToInboxRow`, for a row that a press settled too. */
export const drawnFindingRow: typeof findingRowToInboxRow = (row, catalogId, actions, now, opts = {}) =>
  isSettled(row)
    ? withUndo(findingRowToInboxRow(row, catalogId, new Map(), now, opts), row, catalogId, actions, opts)
    : findingRowToInboxRow(row, catalogId, actions, now, opts)
