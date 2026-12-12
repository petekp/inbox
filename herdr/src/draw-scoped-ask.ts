import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { ROW_COPY } from '../../core/view/rows'
import { scopedAskButtons } from '../../core/view/scoped-plan'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { BodyLine, Field, Mark, RowBlock, TreeStroke } from './blocks'
import { button } from './blocks'
import { plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import type { ScopedActionTarget } from './draw-scoped'
import type { CachedSession } from './herdr-provider'
import { resultLine } from './out'
import type { RowLine } from './out'
import type { LocalResult } from '../../types'

/** What the scoped look keeps about its rows: the selected one, those collapsed, the open field, drafts and failed presses. */
export type ScopedRowUi = {
  selectedKey: string | null
  collapsedRows: ReadonlySet<string>
  typing: string | null
  drafts?: ReadonlyMap<string, string>
  pressErrors: ReadonlyMap<string, string>
}

const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

export function scopedFieldOf(rowId: string, isDiscard: boolean): Field {
  const leave = isDiscard ? ROW_COPY.discard : ROW_COPY.cancel
  return {
    rowId,
    buttons: inFieldOrder({
      submit: button(`${rowId} send`, ROW_COPY.send, FIELD_EMPHASIS.submit, { is: 'send', rowId }),
      leave: button(`${rowId} leave`, leave, FIELD_EMPHASIS.leave, { is: 'leave', rowId, isDiscard }),
    }),
  }
}

export function rowFeedbackOf(
  blockId: string,
  rowId: string,
  entry: CachedSession | undefined,
  pressErrors: ReadonlyMap<string, string>,
  local?: LocalResult,
): RowLine | null {
  const localErr = pressErrors.get(blockId)
  if (localErr) {
    return { text: localErr, tone: 'error', source: { is: 'notSent', reason: localErr, retry: null } }
  }
  if (local) return resultLine(local)
  const line = entry?.queue.lines[rowId]
  if (line) return line
  const activeOut = entry?.queue.outs.find(o => o.rowId === rowId && !o.shown)
  if (activeOut?.pending) {
    return { text: feedbackText(activeOut.pending, 'herdr'), tone: 'muted', source: activeOut.pending }
  }
  return null
}

export const askBlockId = (row: ScopedAskRow): string => `scoped:${row.key}`

/**
 * An ask's row as the Asks tab and the Status tree both draw it: selecting it opens its context, its recommendation's
 * reason and its buttons, and pressing it again collapses it. `source` and `context` name where it came from, which
 * the Status tree leaves to the session the row hangs under.
 */
export function askRowBlock(
  row: ScopedAskRow,
  o: {
    ui: ScopedRowUi
    isSelected: boolean
    actions: Map<string, ScopedActionTarget>
    entry: CachedSession | undefined
    age: string
    source?: string
    context: string | null
    depth?: number
    tree?: TreeStroke[]
  },
): RowBlock {
  const { ui, isSelected, entry } = o
  const blockId = askBlockId(row)
  const isCollapsed = ui.collapsedRows.has(blockId)
  const isOpen = isSelected && !isCollapsed
  const isTyping = isOpen && ui.typing === blockId
  const hasDraft = (ui.drafts?.get(blockId)?.trim().length ?? 0) > 0
  const body: BodyLine[] = isOpen
    ? [
        ...(o.context ? [{ part: 'context' as const, text: o.context, tone: 'muted' as const }] : []),
        ...(row.ask.context ? [{ part: 'detail' as const, text: row.ask.context, tone: null }] : []),
        ...(row.ask.recReason
          ? [{ part: 'note' as const, text: `Recommended: ${row.ask.recReason}`, tone: 'muted' as const }]
          : []),
      ]
    : []

  return {
    kind: 'row',
    id: blockId,
    depth: o.depth ?? 0,
    ...(o.tree ? { tree: o.tree } : {}),
    mark: askMark(row.ask),
    title: row.ask.title,
    age: o.age,
    ...(o.source ? { source: o.source } : {}),
    feedback: rowFeedbackOf(blockId, row.ask.id, entry, ui.pressErrors),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body,
    buttons:
      isOpen && !isTyping
        ? plannedButtons(scopedAskButtons(row, Boolean(entry?.terminal)), {
            rowKey: row.key,
            blockId,
            rowId: row.ask.id,
            sessionKey: row.sessionKey,
            sessionName: row.sessionName,
            entry,
            preconditions: rowPreconditions(row.ask.id, row.ask.rowVersion, entry),
            actions: o.actions,
          })
        : [],
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
  }
}
