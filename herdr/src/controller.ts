import type { RowWait } from '../../core/view/action-plan'
import type { PrPress } from '../../core/view/pr-press'
import type { RowPress } from '../../core/domain/presses'
import { ROW_COPY } from '../../core/view/rows'
import { asksStop, shownStopOf } from '../../core/view/banners'
import { GOAL_KEYS_ID, goalSubmitLabel } from '../../core/view/status-keys'
import type { SessionView } from '../../core/view/session-view'
import { isRowTab } from '../../core/view/tabs'
import type { ShownTab } from '../../core/view/tabs'
import { PERSON_EVENTS, reduceUi } from '../../core/view/ui-controller'
import { openRowOf, selectedOf } from '../../core/view/ui-controller-selection'
import { heldReplies } from '../../core/view/timing'
import type { HostFacts, InputKind, LookConfig, UiCommand, UiEvent, UiState } from '../../core/view/ui-controller-types'
import { isOpenRow, type Block, type Button, type Does, type ViewChange } from './blocks'
import type { LookUi } from './draw'
import type { ReadSession } from '../../core/remote/herdr-read'
import { namedPart, partOf } from './sent-words'
import { rowSignature } from './out'
import type { Out } from './out'
import { foldClickOpens } from './fold-all'
import type { SendOptions } from './press-queue'
import type { HeldRead } from './reads'

/**
 * The Herdr look pulses running marks on the GPU, steps title tints, and times Undo from the session's close. Herdr can
 * stop the task that sends a press.
 */
export const HERDR_LOOK: LookConfig = {
  runningMarks: 'pulse',
  titleTint: 'steps',
  undoClock: 'session',
  countsClicks: true,
  canLoseSends: true,
}

type Applied = { ui: UiState; commands: UiCommand[]; nextWakeAt: number | null }

/** Runs `events` through the shared controller in order, each on the state the last one left. */
export function applyEvents(ui: UiState, view: SessionView, events: readonly UiEvent[], now: number): Applied {
  let applied: Applied = { ui, commands: [], nextWakeAt: null }
  for (const event of events) {
    const step = reduceUi(applied.ui, view, event, now)
    applied = { ui: step.ui, commands: [...applied.commands, ...step.commands], nextWakeAt: step.nextWakeAt }
  }

  return applied
}

/** What the published session says about its host. The stop's banner at the top of Asks holds the tab's place. */
export const hostFactsOf = (read: Extract<ReadSession, { is: 'read' }>): HostFacts => ({
  isFetchingPrs: read.isFetchingPrs,
  hasAsksBlocker: asksStop(shownStopOf(read.session)) !== null,
  lastTypedMessageAt: read.session.presence.lastTypedMessageAt,
})

/** What the drawing reads of the controller's state: the shown tab, its cursor's row, folds and the open field. */
export const lookUiOf = (ui: UiState, view: SessionView | null): LookUi => ({
  tab: ui.tab,
  selected: view !== null && isRowTab(ui.tab) ? selectedOf(ui, view, ui.tab) : null,
  optionsShown: ui.optionsShown,
  statusUnfolded: ui.statusUnfolded,
  typing: ui.typing,
  holds: {
    replies: heldReplies(ui),
    shownSince: ui.shownSince,
    timesAway: ui.timesAway,
    listInput: ui.listInput,
  },
  drafts: ui.drafts,
})

function changeEvents(c: ViewChange, by: InputKind): UiEvent[] {
  if ('showOptions' in c) return [{ type: 'show-options', id: c.showOptions }]
  if ('toggleFold' in c) return [{ type: 'status-fold', id: c.toggleFold, isOpen: null }]

  return [{ type: 'show-row', ...c.showRow, by }]
}

/**
 * The events a button's press sends. With `isAll`, a fold's button folds or opens every fold of the tab. A field opens
 * with its draft, or with the button's text when it has none, as the goal's Edit gives the goal.
 */
export function buttonEvents(d: Does, ui: UiState, by: InputKind, isAll = false): UiEvent[] {
  const opening = isAll ? foldClickOpens(d, ui) : null
  if (opening !== null) return [{ type: 'fold-all', isOpening: opening }]
  if (d.is === 'view') return changeEvents(d.change, by)
  if (d.is === 'press') return [{ type: 'press', press: d.press, by }]
  if (d.is === 'type') {
    return [{ type: 'open-field', id: d.rowId, ...(d.text === '' ? {} : { seed: d.text }) }]
  }
  if (d.is === 'send') {
    const text = ui.drafts[d.rowId]?.text ?? ''
    return [{ type: 'press', press: { action: 'type', id: d.rowId, text }, by }]
  }
  if (d.is === 'leave') return [{ type: 'close-field', id: d.rowId, isDiscard: d.isDiscard }]
  if (d.is === 'points') return [d.event]

  return []
}

/**
 * A click on a row's title or on a shut row, or on every fold of the tab with `isAll`. The shared title
 * press decides: it expands a collapsed row, opens another, and collapses the open one.
 */
export const titleClickEvents = (id: string, isOpen: boolean, isAll: boolean): UiEvent[] =>
  isAll ? [{ type: 'fold-all', isOpening: !isOpen }] : [{ type: 'title-press', id, by: 'click' }]

/** The events that open row `id` again when a move closed it but `blocks`, the ones on screen, still show it open. */
export function reopenEvents(blocks: readonly Block[], ui: UiState, view: SessionView | null, id: string): UiEvent[] {
  const isOpenOnScreen = blocks.some(b => b.kind === 'row' && b.id === id && isOpenRow(b))
  const isOpen = view !== null && openRowOf(ui, view, ui.tab) === id
  return isOpenOnScreen && !isOpen ? [{ type: 'title-press', id, by: 'key' }] : []
}

const isSamePress = (a: RowPress | PrPress, b: RowPress | PrPress) => JSON.stringify(a) === JSON.stringify(b)

const buttonsIn = (blocks: readonly Block[]): Button[] =>
  blocks.flatMap((b): Button[] => {
    if (b.kind === 'since') return b.decided.flatMap(c => c.buttons)
    return 'buttons' in b ? (b.buttons ?? []) : b.kind === 'empty' ? (b.under?.buttons ?? []) : []
  })

/** The drawn button that makes `press`, for its label, kind and effects, as when the undo key presses a drawn Undo. */
export function buttonOf(blocks: readonly Block[], press: RowPress | PrPress): Button | null {
  return buttonsIn(blocks).find(b => b.does.is === 'press' && isSamePress(b.does.press, press)) ?? null
}

/**
 * What a press command on `view` sends besides its press: its label, kind and effects from the drawn button. The
 * label of a reply, or of answers to points, is Send, or the goal's own.
 */
export function pressSending(
  c: Extract<UiCommand, { kind: 'press' }>,
  b: Button | null,
  view: SessionView | null,
): SendOptions {
  const p = c.press
  const d = b?.does.is === 'press' ? b.does : null
  const isGoal = p.action === 'type' && p.id === GOAL_KEYS_ID
  const label =
    partOf(p) === null ? (b?.label ?? '') : isGoal && view ? goalSubmitLabel(view.statusPage) : ROW_COPY.send
  const part = isGoal ? null : partOf(p)
  const sending = {
    effects: d?.effects ?? [],
    label,
    kind: d?.kind ?? null,
    sender: 'session',
    uiPressId: c.pressId,
  } as const

  return part === null || !('id' in p) ? sending : { ...sending, reply: namedPart(view, p.id, part) }
}

/** The events of typing in a field, which move nothing. */
const TYPING_EVENTS: ReadonlySet<UiEvent['type']> = new Set(['edit-draft', 'point-comment'])

/** The events that change nothing the look draws at once. */
export const UNDRAWN_EVENTS: ReadonlySet<UiEvent['type']> = new Set([...TYPING_EVENTS, 'list-input', 'note-pointer'])

/**
 * Whether `e` is the person's own key or click in the look, which may give the keys to a field it opens. A pointer
 * moving over the list and typing are the person's too, but move nothing.
 */
export const isLookMove = (e: UiEvent): boolean => PERSON_EVENTS.has(e.type) && !UNDRAWN_EVENTS.has(e.type)

/** Whether `e` only presses a button, which leaves the selection, the folds and the page as they are. */
export const isPressOnly = (e: UiEvent): boolean => e.type === 'press' || e.type === 'undo-key'

const PICKS: ReadonlySet<UiEvent['type']> = new Set(['show-tab', 'show-row', 'select', 'title-press', 'open-field'])

/** Whether `e` picks the tab or the row the person goes to, whatever was selected before. */
export const isPick = (e: UiEvent): boolean => PICKS.has(e.type)

/** The placeholder of each field the drawn buttons open, by row. */
export const fieldHints = (blocks: readonly Block[]): Record<string, string> =>
  Object.fromEntries(buttonsIn(blocks).flatMap(b => (b.does.is === 'type' ? [[b.does.rowId, b.does.hint]] : [])))

/** Whether `blocks` have a place for the text field of row `rowId`. */
export const hasField = (blocks: readonly Block[], rowId: string): boolean =>
  blocks.some(b => {
    if (b.kind === 'since') return b.decided.some(c => c.field?.rowId === rowId)
    const field = b.kind === 'row' || b.kind === 'field' ? b.field : b.kind === 'empty' ? b.under?.field : null
    return field?.rowId === rowId
  })

/**
 * A press the look had out at a draw: its id, its row, the row as the look drew it when pressed, and whether the opens
 * and copies the look runs itself had ended.
 */
type DrawnOut = Pick<Out, 'pressId' | 'rowId' | 'before'> & { hasRun: boolean }

/**
 * What a draw showed: its tab, its rows, the presses out, and the last press the host's file named. Rows are null
 * when it showed no inbox, as while a session is read.
 */
export type LastDraw = { tab: ShownTab; rows: RowWait[] | null; outs: DrawnOut[]; lastPressId: string | null }

export const NO_DRAW: LastDraw = { tab: 'needsYou', rows: null, outs: [], lastPressId: null }

/** What a draw of the inbox shows of the presses: its tab and rows, the presses out, and the host's last press. */
export const drawOf = (tab: ShownTab, rows: RowWait[], outs: readonly Out[], read: HeldRead | null): LastDraw => ({
  tab,
  rows,
  outs: outs.map(o => ({ pressId: o.pressId, rowId: o.rowId, before: o.before, hasRun: o.result !== null })),
  lastPressId: (read?.is === 'read' && read.lastPress?.id) || null,
})

const waitsIn = (rows: RowWait[], id: string) => rows.some(r => r.id === id && r.isWaiting)

/**
 * Whether this draw shows the answer to a press the look had out at the last draw: the opens and copies the look ran
 * itself ended, the host's file names the press as its last for the first time, the press's row changed, or, on the
 * same tab, its row no longer waits. What the answer brings is then the person's, so it shows and glides at once.
 */
export function isAnswerDraw(last: LastDraw, now: LastDraw, view: SessionView | null): boolean {
  const hasRun = (o: DrawnOut) => !o.hasRun && now.outs.some(n => n.pressId === o.pressId && n.hasRun)
  const isNamed = (o: DrawnOut) => now.lastPressId === o.pressId && last.lastPressId !== o.pressId
  const isChanged = (o: DrawnOut) => view !== null && rowSignature(view, o.rowId) !== o.before
  if (last.outs.some(o => hasRun(o) || isNamed(o) || isChanged(o))) return true
  const lastRows = last.tab === now.tab ? last.rows : null
  const rows = now.rows
  if (rows === null || lastRows === null) return false

  return last.outs.some(o => waitsIn(lastRows, o.rowId) && !waitsIn(rows, o.rowId))
}
