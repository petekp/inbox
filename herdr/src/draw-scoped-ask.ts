import type { SessionKey, SummaryRowFeedback } from '../../core/domain/session-tree'
import { feedbackOf, feedbackText, notSentOf } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { scopedWithGoThere, type NamedBy } from '../../core/view/go-there'
import { DOT, ROW_COPY } from '../../core/view/rows'
import {
  ownRowOf,
  prAskPage,
  scopedAnswerTree,
  scopedAskButtons,
  scopedAskId,
  scopedAskMark,
  scopedConnector,
} from '../../core/view/scoped-plan'
import type { ScopedAskRow } from '../../core/view/scoped-view'
import { holdsUp } from '../../core/view/scoped-cards'
import { askLines, rowFrom } from '../../core/view/scoped-from'
import type { ScopedGroup } from '../../core/view/scoped-groups'
import { stopResumeLine } from '../../core/view/scoped-resume'
import { answerLines, resultsLine, sideBySideOf } from './answer-lines'
import type { BodyLine, Field, RowBlock } from './blocks'
import { button, commandLine } from './blocks'
import { answerButtonId, fromLines, plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import type { ScopedActionTarget } from './draw-scoped'
import { besideUnsent, resultLine, type RowLine } from './out'
import type { RowSession } from './row-inputs'
import { overPublished, rowStatus } from './row-status'
import type { LocalResult } from '../../types'

/** What the scoped look keeps about its rows: the selected one, those collapsed, those with every answer shown, the open field, drafts, failed presses and what its presses opened. */
export type ScopedRowUi = {
  selectedKey: string | null
  /** The session on the terminal the look follows, whose rows on All offer no way to its terminal. */
  followedKey?: SessionKey | null
  collapsedRows: ReadonlySet<string>
  /** The rows whose long list of answers shows in full. */
  optionsShown: ReadonlySet<string>
  typing: string | null
  drafts?: ReadonlyMap<string, string>
  pressErrors: ReadonlyMap<string, string>
  /** How the opens and copies the look ran for a row went, by its block. */
  localResults: ReadonlyMap<string, LocalResult>
  /** Finds the session an ask sends the person to. */
  namedBy?: NamedBy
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

/** Row `rowId`'s last message, when it was not sent: `line` of this look's own queue, or the one its session saved. */
function notSentOn(rowId: string, entry: RowSession | undefined, line: RowLine | undefined): RowBlock['feedback'] {
  const last = line?.above ?? line
  if (last?.source.is === 'notSent' && !last.isOpen) return last
  const view = entry?.view
  const press = view?.lastActions[rowId]
  const saved = view && press ? notSentOf(feedbackOf(rowId, press, undefined, view.turns, press.at)) : null

  return saved && rowStatus(saved, f => feedbackText(f, 'herdr'))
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
  const line = entry?.queue.lines[rowId]
  if (local && failed === null)
    return overPublished(resultLine(local, entry?.machine ?? null), notSentOn(rowId, entry, line))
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
 * An ask's row as the Asks tab and All draw it: selecting it opens the session it came from, on the line under its
 * title, its command, its context, its answers, each with its note, and its buttons, and pressing it again collapses it.
 * `context` is that session's goal. A row on All has `card`: `source` is the line under its title, open or closed.
 * `isOwn` leaves out the session of a row under its own goal, and `isNamedAbove` says that the page gives its name there.
 * A pull request's row has what it needs as its `source`. A project's question on an empty tab has `openLead`, which that
 * line says first once the row is open.
 */
export function askRowBlock(
  row: ScopedAskRow,
  o: {
    ui: ScopedRowUi
    isSelected: boolean
    actions: Map<string, ScopedActionTarget>
    entry: RowSession | undefined
    age: string | null
    card?: { source: string | null; isOwn: boolean; isNamedAbove: boolean }
    /** The group whose heading the row is under. */
    group?: ScopedGroup
    openLead?: string
    opens?: SessionKey
    context: string | null
  },
): RowBlock {
  const { ui, isSelected, entry, card } = o
  const blockId = scopedAskId(row)
  const isCollapsed = ui.collapsedRows.has(blockId)
  const isOpen = isSelected && !isCollapsed
  const isTyping = isOpen && ui.typing === blockId
  const hasGoThere = entry?.terminal != null && holdsUp(row)
  const isAllShown = ui.optionsShown.has(blockId)
  const own = isOpen ? ownRowOf(entry?.pressed?.view ?? entry?.view, row.ask.id) : null
  const named = own?.item ? (ui.namedBy?.(row.sessionKey, own.item) ?? null) : null
  const local = ui.localResults.get(blockId)
  const connector = isOpen ? scopedConnector(row, isAllShown) : null
  const answerTree = scopedAnswerTree(row, isAllShown)
  const answers = (answerTree?.notes ?? []).map((note, n) => ({ buttonId: answerButtonId(row.key, n), note }))
  const { pr } = row.ask
  const { title, under, isNamedByTitle } = askLines(row, o.openLead !== undefined || card?.isNamedAbove)
  const source = (pr ? under : [under, card?.source].filter(Boolean).join(DOT)) || null
  const isSourceFirst = source !== null && o.openLead === undefined
  const lead = isSourceFirst ? source : (o.openLead ?? null)
  const from = isOpen && !card?.isOwn ? rowFrom(row, { group: o.group, isNamedByTitle }) : null
  const contextLine = (text: string | null): BodyLine[] => (text ? [{ part: 'context', text, tone: 'muted' }] : [])
  const hasDraft = (ui.drafts?.get(blockId)?.trim().length ?? 0) > 0
  const buttons = isOpen
    ? plannedButtons(scopedWithGoThere(scopedAskButtons(row, hasGoThere, isAllShown, own, true), named), {
        rowKey: row.key,
        blockId,
        rowId: row.ask.id,
        sessionKey: row.sessionKey,
        sessionName: row.shortName,
        entry,
        preconditions: rowPreconditions(row.ask.id, row.ask.rowVersion, entry),
        actions: o.actions,
        own,
        local,
        connector,
        openUrl: prAskPage(row.ask),
        ...(pr ? { prAsk: pr } : {}),
      }).filter(b => !isTyping || b.isOption)
    : []
  const reasonLines: BodyLine[] =
    row.ask.recReason && !answerTree ? [{ part: 'note', text: `Recommended: ${row.ask.recReason}`, tone: 'muted' }] : []
  const body: BodyLine[] = isOpen
    ? [
        ...(from && !isSourceFirst ? fromLines(from, lead) : []),
        ...(row.ask.command ? [commandLine(row.ask.command)] : []),
        ...contextLine(o.context),
        ...contextLine(pr ? null : row.ask.context),
        ...(connector === 'results' ? [] : reasonLines),
        ...(connector === 'results' ? [resultsLine(buttons), ...reasonLines] : answerLines(answers)),
      ]
    : []

  return {
    kind: 'row',
    id: blockId,
    depth: 0,
    mark: scopedAskMark(row),
    title,
    age: o.age,
    ...(source ? { source, isPlainSource: true as const } : {}),
    ...(from && isSourceFirst ? { from } : {}),
    ...(o.opens ? { opens: o.opens } : {}),
    feedback: rowFeedbackOf(blockId, row.ask.id, entry, ui.pressErrors, local, row.ask.feedback) ?? stopLineOf(row),
    settled: null,
    isDim: false,
    isSelectable: true,
    isSelected,
    ...(isCollapsed ? { isCollapsed: true as const } : {}),
    body,
    ...(connector ? { connector } : {}),
    ...(isOpen && answerTree ? sideBySideOf(answers, answerTree.answerRow) : {}),
    buttons,
    field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
  }
}
