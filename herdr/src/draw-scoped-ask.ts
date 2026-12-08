import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { actionLabel, ROW_COPY } from '../../core/view/rows'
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

export function isRowPressOut(rowId: string, entry: CachedSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown) ?? false
}

export const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

export function askButtons(
  row: ScopedAskRow,
  actions: Map<string, ScopedActionTarget>,
  entry: CachedSession | undefined,
): Button[] {
  const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id]
  const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
  const isOut = isRowPressOut(row.ask.id, entry)
  const buttons: Button[] = []

  const register = (
    id: string,
    label: string,
    emphasis: Button['emphasis'],
    press: RowPress,
    hotkey?: string,
  ): Button => {
    actions.set(id, { id, sessionKey: row.sessionKey, press, label, preconditions })
    return {
      ...button(
        id,
        label,
        emphasis,
        { is: 'press', press, effects: [], kind: press.action === 'resume' ? 'handoff' : 'mark' },
        hotkey,
      ),
      isOut,
    }
  }

  const pushFocus = () => {
    if (!entry?.terminal) return
    const focusId = `${row.key} session`
    actions.set(focusId, {
      id: focusId,
      sessionKey: row.sessionKey,
      label: 'Go to session',
      preconditions: [],
      focusTerminal: entry.terminal,
    })
    buttons.push(button(focusId, 'Go to session', 'normal', { is: 'focusTerminal' }, 'g'))
  }

  if (row.ask.kind === 'stop') {
    if (row.ask.actions.includes('Resume')) {
      const resumeOut = isRowPressOut('session', entry)
      const id = `${row.key} resume`
      const press: RowPress = { action: 'resume', id: 'session' }
      actions.set(id, { id, sessionKey: row.sessionKey, press, label: 'Resume', preconditions })
      buttons.push({
        ...button(id, 'Resume', 'primary', { is: 'press', press, effects: [], kind: 'handoff' }, 'r'),
        isOut: resumeOut,
      })
    }
    pushFocus()
    return buttons
  }

  if (row.ask.kind === 'dialog' || row.ask.kind === 'permission') {
    pushFocus()
    return buttons
  }

  const orderedOptions =
    row.ask.rec && row.ask.options.includes(row.ask.rec)
      ? [row.ask.rec, ...row.ask.options.filter(o => o !== row.ask.rec)]
      : [...row.ask.options]

  if (orderedOptions.length > 0) {
    for (let i = 0; i < orderedOptions.length; i++) {
      const opt = orderedOptions[i]!
      const isPrimary = opt === row.ask.rec
      const label = actionLabel({ label: opt, isPrimary })
      const hotkey = i === 0 ? 'y' : i === 1 ? 'n' : String(i + 1)
      buttons.push(
        register(
          `${row.key} opt-${i}`,
          label,
          isPrimary ? 'primary' : 'normal',
          { action: 'answer', id: row.ask.id, option: opt },
          hotkey,
        ),
      )
    }
  } else if (row.ask.kind === 'task') {
    buttons.push(register(`${row.key} done`, 'Done', 'primary', { action: 'done', id: row.ask.id }, 'y'))
  }

  const blockId = `scoped:${row.key}`
  const hasDirectAnswer = orderedOptions.length > 0 || row.ask.kind === 'task'
  buttons.push({
    ...button(
      `${row.key} reply`,
      'Reply',
      hasDirectAnswer ? 'quiet' : 'primary',
      { is: 'type', rowId: blockId, text: '', hint: `Reply to ${row.sessionName}…` },
      't',
    ),
    isOut,
  })

  pushFocus()

  buttons.push(register(`${row.key} dismiss`, 'Dismiss', 'quiet', { action: 'dismiss', id: row.ask.id }, 'd'))

  return buttons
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
    buttons: isOpen && !isTyping ? askButtons(row, o.actions, entry) : [],
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
  }
}
