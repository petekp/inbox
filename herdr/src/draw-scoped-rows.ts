import type { LocalResult } from '../../types'
import { prNumberText, prPageOf } from '../../core/domain/forge'
import type { SessionKey } from '../../core/domain/session-tree'
import { summaryAgeAt } from '../../core/view/feedback'
import { FINDING_GROUPS } from '../../core/view/help'
import { ROW_COPY } from '../../core/view/rows'
import { rowFrom } from '../../core/view/scoped-from'
import { scopedFindingButtons, scopedPrButtons } from '../../core/view/scoped-plan'
import type { ScopedFindingRow, ScopedPrRow } from '../../core/view/scoped-view'
import type { BodyLine, PrBlock, RowBlock } from './blocks'
import { controlLines } from './control-lines'
import type { ScopedActionTarget, ScopedReplyTarget } from './draw-scoped'
import { rowFeedbackOf, scopedFieldOf, type ScopedRowUi } from './draw-scoped-ask'
import { joinedLine } from './row-status'
import { fromLines, plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import { scopedSettledBlock } from './draw-scoped-settled'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'
import { spansOf } from './styled-words'

/** What the rows of several sessions draw with, and the maps that what they do is added to. */
export type PageRows = {
  ui: ScopedRowUi
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  lookup: (key: SessionKey) => RowSession | undefined
  clock: RowClock
}

/** A finding of one of several sessions. */
export function findingRowBlock(
  row: ScopedFindingRow,
  { ui, actions, replyTargets, lookup, clock }: PageRows,
  isSelected: boolean,
): RowBlock {
  if (row.settled) return scopedSettledBlock(row, row.settled, { ui, actions, replyTargets, lookup, clock })
  const { drafts, typing } = ui
  const blockId = `scoped:${row.key}`
  const isCollapsed = ui.collapsedRows.has(blockId)
  const entry = lookup(row.sessionKey)
  const preconditions = rowPreconditions(row.finding.id, row.finding.rowVersion, entry)
  replyTargets.set(blockId, {
    blockId,
    sessionKey: row.sessionKey,
    rowId: row.finding.id,
    preconditions,
    label: ROW_COPY.send,
  })
  const isOpen = isSelected && !isCollapsed
  const isTyping = isOpen && typing === blockId
  const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0
  const planned = isOpen
    ? plannedButtons(scopedFindingButtons(row), {
        rowKey: row.key,
        blockId,
        rowId: row.finding.id,
        sessionKey: row.sessionKey,
        sessionName: row.shortName,
        entry,
        preconditions,
        actions,
      })
    : []
  const controls = controlLines(planned, {
    id: blockId,
    kind: 'finding',
    isTyping,
    isShown: id => ui.optionsShown.has(id),
    reasons: [],
    canPutOff: isOpen,
  })
  const { mark, tone } = FINDING_GROUPS[row.finding.kind]
  const { detail } = row.finding
  const body: BodyLine[] = isOpen
    ? [
        ...fromLines(rowFrom(row)),
        ...(detail ? [{ part: 'detail' as const, text: detail, ...spansOf(detail), tone: null }] : []),
        ...controls.body,
      ]
    : []

  return {
    kind: 'row',
    id: blockId,
    depth: 0,
    mark: { text: mark, tone, isRunning: false },
    title: row.finding.title,
    age: clock.ageOf(summaryAgeAt(row.finding)),
    opens: row.sessionKey,
    feedback: rowFeedbackOf(blockId, row.finding.id, entry, ui.pressErrors, undefined, row.finding.feedback),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body,
    buttons: controls.buttons,
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
  }
}

/** What the last press on a PR's row says on it. */
const prFeedbackOf = (
  row: ScopedPrRow,
  lookup: PageRows['lookup'],
  pressErrors: ReadonlyMap<string, string>,
  local?: LocalResult,
): RowBlock['feedback'] =>
  joinedLine(rowFeedbackOf(`scoped:${row.key}`, `pr:${row.pr.ref}`, lookup(row.owningSessionKey), pressErrors, local))

/** A PR of one of several sessions. `unlisted` names the sessions that have it. */
export function prRowBlock(
  row: ScopedPrRow,
  { ui, actions, lookup }: Pick<PageRows, 'ui' | 'actions' | 'lookup'>,
  unlisted: string[],
): PrBlock {
  const blockId = `scoped:${row.key}`
  const rowId = `pr:${row.pr.ref}`
  const entry = lookup(row.owningSessionKey)
  const url = prPageOf(row.pr.url, row.pr.ref)
  const local = ui.localResults.get(blockId)

  return {
    kind: 'pr',
    id: blockId,
    number: prNumberText(row.pr.ref, row.pr.number),
    title: row.pr.title,
    status: { text: row.pr.status, tone: row.pr.tone },
    unlisted,
    error: null,
    warning: null,
    buttons: plannedButtons(scopedPrButtons(row, Boolean(url)), {
      rowKey: row.key,
      blockId,
      rowId,
      sessionKey: row.owningSessionKey,
      sessionName: row.owningSessionName,
      entry,
      preconditions: [],
      actions,
      ...(url ? { openUrl: url } : {}),
      prNumber: row.pr.number,
      local,
    }),
    feedback: prFeedbackOf(row, lookup, ui.pressErrors, local),
  }
}
