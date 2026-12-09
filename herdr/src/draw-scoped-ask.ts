import type { Precondition } from '../../core/domain/preconditions'
import { prName } from '../../core/domain/forge'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { ROW_COPY } from '../../core/view/rows'
import type { Effect } from '../../core/view/press-reducer'
import type { PrPress } from '../../core/view/pr-press'
import type { ScopedButton } from '../../core/view/scoped-plan'
import { scopedAskButtons } from '../../core/view/scoped-plan'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import type { BodyLine, Button, Field, Mark, RowBlock, TreeStroke } from './blocks'
import { button } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import type { CachedSession } from './herdr-provider'
import type { RowLine } from './out'

/** What the scoped look keeps about its rows: the selected one, those collapsed, the open field, drafts and failed presses. */
export type ScopedRowUi = {
  selectedKey: string | null
  collapsedRows: ReadonlySet<string>
  typing: string | null
  drafts?: ReadonlyMap<string, string>
  pressErrors: ReadonlyMap<string, string>
}

function isRowPressOut(rowId: string, entry: CachedSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown) ?? false
}

const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

const HANDOFF_PRESSES: ReadonlySet<string> = new Set(['resume', 'address'])

function pressKindOf(press: RowPress | PrPress): 'handoff' | 'local' | 'mark' {
  if (press.action === 'pr-open') return 'local'
  return HANDOFF_PRESSES.has(press.action) ? 'handoff' : 'mark'
}

/**
 * Draws a scoped row's planned buttons, in the plan's order with the plan's keys, and registers what each one does.
 * `rowId` is the row's id in its own session, which a press's feedback is read by.
 */
export function plannedButtons(
  planned: readonly ScopedButton<RowPress | PrPress>[],
  o: {
    rowKey: string
    blockId: string
    rowId: string
    sessionKey: SessionKey
    sessionName: string
    entry: CachedSession | undefined
    preconditions: Precondition[]
    actions: Map<string, ScopedActionTarget>
    openUrl?: string
    prNumber?: number
  },
): Button[] {
  const { rowKey, entry, actions } = o
  const isOut = isRowPressOut(o.rowId, entry)
  let answers = 0
  const idOf = (press: RowPress | PrPress): string =>
    press.action === 'answer' ? `${rowKey} opt-${answers++}` : `${rowKey} ${press.action}`

  return planned.map((step): Button => {
    const hotkey = step.hotkey ?? undefined
    if (step.is === 'reply')
      return {
        ...button(
          `${rowKey} reply`,
          step.label,
          step.emphasis,
          { is: 'type', rowId: o.blockId, text: '', hint: `Reply to ${sessionDisplayName(o.sessionName)}…` },
          hotkey,
        ),
        isOut,
      }
    if (step.is === 'go-to-session') {
      const id = `${rowKey} session`
      actions.set(id, {
        id,
        sessionKey: o.sessionKey,
        label: step.label,
        preconditions: [],
        focusTerminal: entry?.terminal,
      })
      return button(id, step.label, step.emphasis, { is: 'focusTerminal' }, hotkey)
    }
    const { press, label, emphasis } = step
    const id = idOf(press)
    const openUrl = press.action === 'pr-open' ? o.openUrl : undefined
    actions.set(id, {
      id,
      sessionKey: o.sessionKey,
      press,
      label,
      preconditions: o.preconditions,
      ...(openUrl ? { openUrl } : {}),
    })
    const effects: Effect[] =
      press.action === 'pr-open' && openUrl
        ? [{ kind: 'open', name: prName(press.ref, o.prNumber), target: openUrl }]
        : []
    return {
      ...button(id, label, emphasis, { is: 'press', press, effects, kind: pressKindOf(press) }, hotkey),
      isOut: press.action === 'resume' ? isRowPressOut('session', entry) : isOut,
    }
  })
}

export function rowPreconditions(
  rowId: string,
  rowVersion: string | null | undefined,
  entry: CachedSession | undefined,
): Precondition[] {
  const version = rowVersion ?? entry?.view?.drawnVersions.rows[rowId]
  return version ? [{ kind: 'row-version', row: rowId, version }] : []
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
  entry: CachedSession | undefined,
  pressErrors: ReadonlyMap<string, string>,
): RowLine | null {
  const localErr = pressErrors.get(blockId)
  if (localErr) {
    return { text: localErr, tone: 'error', source: { is: 'notSent', reason: localErr, retry: null } }
  }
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
 * reason and its buttons, and pressing it again collapses it. `age` and `context` name where it came from, which the
 * Status tree leaves to the session the row hangs under.
 */
export function askRowBlock(
  row: ScopedAskRow,
  o: {
    ui: ScopedRowUi
    isSelected: boolean
    actions: Map<string, ScopedActionTarget>
    entry: CachedSession | undefined
    age: string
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
