import { prNumberText, prPageOf } from '../../core/domain/forge'
import type { SessionKey } from '../../core/domain/session-tree'
import { ROW_COPY } from '../../core/view/rows'
import { scopedFindingButtons, scopedPrButtons } from '../../core/view/scoped-plan'
import type { ScopedFindingRow, ScopedPrRow } from '../../core/view/scoped-view'
import type { LocalResult } from '../../types'
import type { PrBlock, RowBlock } from './blocks'
import type { ScopedActionTarget, ScopedReplyTarget } from './draw-scoped'
import { rowFeedbackOf, scopedFieldOf, type ScopedRowUi } from './draw-scoped-ask'
import { plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** What the rows of several sessions draw with, and the maps that what they do is added to. */
export type PageRows = {
  ui: ScopedRowUi
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  lookup: (key: SessionKey) => RowSession | undefined
  clock: RowClock
}

/**
 * A finding of one of several sessions. `source` names the session, and `opens` its page. A row under the heading of its
 * kind takes no mark, as on a session's own page.
 */
export function findingRowBlock(
  row: ScopedFindingRow,
  { ui, actions, replyTargets, lookup, clock }: PageRows,
  from: { isSelected: boolean; source: string | null; opens: SessionKey | null; isUnderKind: boolean },
): RowBlock {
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
  const isOpen = from.isSelected && !isCollapsed
  const isTyping = isOpen && typing === blockId
  const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0
  const canGoToTerminal = Boolean(entry?.terminal) && row.sessionKey !== ui.followedKey
  const buttons =
    isOpen && !isTyping
      ? plannedButtons(scopedFindingButtons(row, canGoToTerminal), {
          rowKey: row.key,
          blockId,
          rowId: row.finding.id,
          sessionKey: row.sessionKey,
          sessionName: row.sessionName,
          entry,
          preconditions,
          actions,
        })
      : []
  const isIssue = row.finding.kind === 'issue'

  return {
    kind: 'row',
    id: blockId,
    depth: 0,
    mark: from.isUnderKind
      ? null
      : { text: isIssue ? '!' : '✦', tone: isIssue ? 'issue' : 'opportunity', isRunning: false },
    title: row.finding.title,
    age: clock.ageOf(row.finding.at),
    ...(from.source ? { source: from.source } : {}),
    ...(from.opens === null ? {} : { opens: from.opens }),
    feedback: rowFeedbackOf(blockId, row.finding.id, entry, ui.pressErrors, undefined, row.finding.feedback),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected: from.isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body: isOpen && row.finding.detail ? [{ part: 'detail', text: row.finding.detail, tone: null }] : [],
    buttons,
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
  }
}

/** A PR of one of several sessions. `unlisted` names the sessions that have it. */
export function prRowBlock(
  row: ScopedPrRow,
  { ui, actions, lookup }: Pick<PageRows, 'ui' | 'actions' | 'lookup'>,
  localResults: ReadonlyMap<string, LocalResult> | undefined,
  unlisted: string[],
): PrBlock {
  const blockId = `scoped:${row.key}`
  const rowId = `pr:${row.pr.ref}`
  const entry = lookup(row.owningSessionKey)
  const url = prPageOf(row.pr.url, row.pr.ref)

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
    }),
    feedback: rowFeedbackOf(blockId, rowId, entry, ui.pressErrors, localResults?.get(blockId)),
  }
}
