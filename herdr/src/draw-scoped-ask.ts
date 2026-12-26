import type { SessionKey, SummaryRowFeedback } from '../../core/domain/session-tree'
import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { ROW_COPY } from '../../core/view/rows'
import { scopedAskButtons, scopedAskId, scopedAskMark } from '../../core/view/scoped-plan'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import { holdsUp } from '../../core/view/scoped-cards'
import { rowFrom } from '../../core/view/scoped-from'
import type { ScopedGroup } from '../../core/view/scoped-groups'
import { stopResumeLine } from '../../core/view/scoped-resume'
import type { BodyLine, Field, RowBlock, TreeStroke } from './blocks'
import { button } from './blocks'
import { fromLines, plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import type { ScopedActionTarget } from './draw-scoped'
import { besideUnsent, resultLine, type RowLine } from './out'
import type { RowSession } from './row-inputs'
import type { LocalResult } from '../../types'

/** What the scoped look keeps about its rows: the selected one, those collapsed, the open field, drafts and failed presses. */
export type ScopedRowUi = {
  selectedKey: string | null
  /** The session on the terminal the look follows. */
  followedKey?: SessionKey | null
  collapsedRows: ReadonlySet<string>
  typing: string | null
  drafts?: ReadonlyMap<string, string>
  pressErrors: ReadonlyMap<string, string>
}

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
  entry: RowSession | undefined,
  pressErrors: ReadonlyMap<string, string>,
  local?: LocalResult,
  feedback?: SummaryRowFeedback | null,
): RowBlock['feedback'] {
  const reason = pressErrors.get(blockId)
  const failed: RowLine | null = reason
    ? { text: reason, tone: 'error', source: { is: 'notSent', reason, retry: null } }
    : null
  if (local && failed === null) return resultLine(local, entry?.machine ?? null)
  const line = entry?.queue.lines[rowId]
  if (failed && line?.unsent) return besideUnsent(failed, { ...line, text: line.unsent })
  if (failed) return failed
  if (line) return line
  const activeOut = entry?.queue.outs.find(o => o.rowId === rowId && !o.shown)
  if (activeOut?.pending) {
    return { text: feedbackText(activeOut.pending, 'herdr'), tone: 'muted', source: activeOut.pending }
  }
  if (feedback?.text) {
    const tone = feedback.tone === 'error' || feedback.tone === 'done' ? feedback.tone : 'muted'
    return { text: feedback.text, tone, source: null }
  }
  return null
}

/** A stop's line from its last Resume, as its host recorded it. */
function stopLineOf(row: ScopedAskRow): RowBlock['feedback'] {
  const line = stopResumeLine(row)
  return line ? { ...line, source: null } : null
}

/**
 * An ask's row as the Asks tab and the Status tree both draw it: selecting it opens its context, its recommendation's
 * reason, the session it came from and its buttons, and pressing it again collapses it. `context` is that session's
 * goal, which the Status tree leaves to the session the row hangs under. A row in a card on All has `card`: it says
 * where it came from under its title, in `source`, and its Go there is a button.
 */
export function askRowBlock(
  row: ScopedAskRow,
  o: {
    ui: ScopedRowUi
    isSelected: boolean
    actions: Map<string, ScopedActionTarget>
    entry: RowSession | undefined
    age: string | null
    card?: { source: string | null }
    /** The group whose heading the row is under. */
    group?: ScopedGroup
    opens?: SessionKey
    context: string | null
    depth?: number
    tree?: TreeStroke[]
  },
): RowBlock {
  const { ui, isSelected, entry, card } = o
  const blockId = scopedAskId(row)
  const isCollapsed = ui.collapsedRows.has(blockId)
  const isOpen = isSelected && !isCollapsed
  const isTyping = isOpen && ui.typing === blockId
  const isFollowed = row.sessionKey === ui.followedKey
  const terminal = entry?.terminal ?? null
  const hasGoThere = terminal !== null && (holdsUp(row) || (card !== undefined && !isFollowed))
  const hasDraft = (ui.drafts?.get(blockId)?.trim().length ?? 0) > 0
  const body: BodyLine[] = isOpen
    ? [
        ...(o.context ? [{ part: 'context' as const, text: o.context, tone: 'muted' as const }] : []),
        ...(row.ask.context ? [{ part: 'context' as const, text: row.ask.context, tone: 'muted' as const }] : []),
        ...(row.ask.recReason
          ? [{ part: 'note' as const, text: `Recommended: ${row.ask.recReason}`, tone: 'muted' as const }]
          : []),
        ...(card
          ? []
          : fromLines(rowFrom(row, { group: o.group }), {
              id: `${row.key} session`,
              sessionKey: row.sessionKey,
              terminal: isFollowed ? null : terminal,
              actions: o.actions,
            })),
      ]
    : []

  return {
    kind: 'row',
    id: blockId,
    depth: o.depth ?? 0,
    ...(o.tree ? { tree: o.tree } : {}),
    mark: scopedAskMark(row),
    title: row.ask.title,
    age: o.age,
    ...(card?.source ? { source: card.source } : {}),
    ...(o.opens ? { opens: o.opens } : {}),
    feedback: rowFeedbackOf(blockId, row.ask.id, entry, ui.pressErrors, undefined, row.ask.feedback) ?? stopLineOf(row),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body,
    buttons:
      isOpen && !isTyping
        ? plannedButtons(scopedAskButtons(row, hasGoThere), {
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
