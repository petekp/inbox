import { isPrPress } from '../../core/view/pr-press'
import { HERDR_ASK_BUTTONS } from '../../core/remote/herdr-ask'
import { drawableText } from '../../core/domain/text'
import { fieldExit } from '../../core/view/rows'
import { CLEAR_FINISHED_ID, PR_REFRESH_ID, RANK_AGAIN_ID } from '../../core/view/pr-rows'
import { shownTabs, isRowTab } from '../../core/view/tabs'
import { steppedIndex } from '../../core/view/action-plan'
import { firstWaiting } from '../../core/view/open-row'
import { COLLAPSE_KEY, FOLD_ALL_KEY, UNDO_KEY } from '../../core/view/help'
import { GOAL_KEYS_ID } from '../../core/view/status-keys'
import { stepsKeyRows, stepsSelected } from '../../core/view/steps-keys'
import { reduceUi } from '../../core/view/ui-controller'
import { collapsedOf, isGuardedPress } from '../../core/view/ui-controller-selection'
import type { UiCommand, UiEvent, UiState } from '../../core/view/ui-controller-types'
import { unsavedResponses } from '../../core/view/ui-controller-sent-reply'
import { withUnshownReplies } from '../../core/view/unshown-press'
import { entriesOf } from './panel-entries'
import { focusOf, isSelectable, isShut, linesOf, pageFocus, waitsOf } from './panel-lines'
import type { Button, Line } from './panel-lines'
import type { LocalPress, PanelScreen, PanelUi } from './panel'

type Local = Pick<
  PanelUi,
  'focus' | 'resuming' | 'resumeFailure' | 'opened' | 'lostField' | 'pageTop' | 'pageReveal' | 'rowScroll'
>

/** What one key does: controller events, then the panel's own fields, a press the panel runs itself, or a close. */
type KeyPlan = { events?: UiEvent[]; patch?: Partial<Local>; press?: LocalPress; close?: true }

export type KeyResult = {
  ui: PanelUi
  commands: UiCommand[]
  nextWakeAt: number | null
  press?: LocalPress
  close?: true
}

/** `screen` with the collapses the person made and the replies they sent that the view does not show yet. */
export const withUnshownChanges = (screen: PanelScreen, ui: UiState): PanelScreen => ({
  ...screen,
  view: withUnshownReplies({ ...screen.view, collapsed: collapsedOf(ui, screen.view) }, ui.pressesOut),
})

/**
 * The PRs tab's own lines, above its PR blocks: Refresh PRs, Clear merged and closed, and the changed line with Rank
 * again.
 */
const PR_TAB_LINE_IDS: readonly string[] = [PR_REFRESH_ID, CLEAR_FINISHED_ID, RANK_AGAIN_ID]

const cursorOf = (ui: UiState): string | null => (isRowTab(ui.tab) ? ui.selection[ui.tab].id : ui.statusSelection)

/**
 * `shared`, the controller's state after an event, with the panel's fields from `before`. A button's focus and a
 * reopened row last while the cursor stays on their row. A tab that starts showing starts at its top. The PRs tab, when
 * it starts showing by a tab change or the panel opening, starts at its first waiting row if its cursor was on one of
 * the tab's own lines.
 */
export function withShared(before: PanelUi, shared: UiState): PanelUi {
  const isTabChanged = shared.tab !== before.tab
  const isStartedShowing = isTabChanged || shared.shownSince !== before.shownSince
  const isOnPrTabLine = PR_TAB_LINE_IDS.includes(shared.selection.prs.id ?? '')
  const shown: UiState =
    isStartedShowing && shared.tab === 'prs' && isOnPrTabLine
      ? { ...shared, selection: { ...shared.selection, prs: { id: null, index: -1, guard: null } } }
      : shared
  const cursor = cursorOf(shown)

  return {
    ...shown,
    focus: before.focus?.rowId === cursor && !isTabChanged ? before.focus : null,
    resuming: before.resuming,
    resumeFailure: before.resumeFailure,
    opened: before.opened === cursor && !isTabChanged ? before.opened : null,
    lostField: shared.typing === null ? before.lostField : null,
    pageTop: isTabChanged ? 0 : before.pageTop,
    pageReveal: isTabChanged ? (isRowTab(shared.tab) ? null : true) : before.pageReveal,
    rowScroll: before.rowScroll,
  }
}

/** Runs `events` through the shared controller in order, each on the state the last one left. */
export function applyEvents(screen: PanelScreen, ui: PanelUi, events: UiEvent[], now: number): KeyResult {
  let shared: UiState = ui
  let commands: UiCommand[] = []
  let nextWakeAt: number | null = null
  for (const event of events) {
    const step = reduceUi(shared, screen.view, event, now)
    shared = step.ui
    commands = [...commands, ...step.commands]
    nextWakeAt = step.nextWakeAt
  }

  return { ui: withShared(ui, shared), commands, nextWakeAt }
}

/**
 * The line the shown row tab's cursor is on. A cursor on no row, or on a line it cannot land on, rests on the first
 * line that opens by itself, which may be the stop, else the first line the cursor can land on without opening a row
 * the person responded to. A row the agent closed keeps the cursor while the person's keys hold the close. A row whose
 * open field closed under the person keeps it too, so keys meant for that field reach no other row. One of the PRs tab's
 * own lines keeps the cursor after its press while it draws, though its button is gone. Once it is gone, the cursor
 * rests on no line, so the first waiting PR's Merge never sits one Enter after Refresh PRs.
 */
export function selectedLine(lines: Line[], ui: PanelUi): Line | null {
  if (!isRowTab(ui.tab)) return null
  const id = ui.selection[ui.tab].id
  const current = id === null ? undefined : lines.find(l => l.id === id)
  const isCloseHeld = current !== undefined && ui.heldClose[ui.tab] === current.id
  const hasLostField = current !== undefined && ui.lostField === current.id
  const isPrTabLine = id !== null && PR_TAB_LINE_IDS.includes(id)
  if (current && (isSelectable(current) || isCloseHeld || hasLostField || isPrTabLine)) return current
  if (isPrTabLine) return null
  const responses = unsavedResponses(ui)
  const waits = waitsOf(lines).map(w => ({ ...w, hasResponse: w.hasResponse || responses.has(w.id) }))
  const waiting = firstWaiting(waits)
  const opensResponded = new Set(waits.flatMap(w => (w.hasResponse && !w.isCollapsed ? [w.id] : [])))
  const canRest = (l: Line) =>
    isSelectable(l) && l.id !== CLEAR_FINISHED_ID && (isShut(l, ui) || !opensResponded.has(l.id))

  return lines.find(l => l.id === waiting) ?? lines.find(canRest) ?? null
}

/** Whether the shown tab draws the open field of `typing`: the goal's on the Status page, else the cursor's open row's. */
function isFieldDrawn(screen: PanelScreen, ui: PanelUi, typing: string, now: number): boolean {
  if (!isRowTab(ui.tab)) return typing === GOAL_KEYS_ID
  const line = selectedLine(linesOf(entriesOf(withUnshownChanges(screen, ui), ui, ui.tab, now)), ui)

  return line?.id === typing && line.settled === null && line.isCollapsed !== true
}

/**
 * Closes a field open after a read that the panel no longer draws, so it takes no keys unseen. Its draft stays. `before`
 * is the state before the read, which says whether the person was in that field.
 */
export function closeLostField(screen: PanelScreen, before: PanelUi, ui: PanelUi, now: number): KeyResult | null {
  const { typing } = ui
  if (typing === null || isFieldDrawn(screen, ui, typing, now)) return null
  const closed = applyEvents(screen, ui, [{ type: 'close-field', id: typing, isDiscard: false }], now)

  return { ...closed, ui: { ...closed.ui, lostField: before.typing === typing ? typing : null } }
}

function activate(screen: PanelScreen, ui: PanelUi, line: Line, button: Button): KeyPlan {
  const { press } = button
  if (button.isOut) return {}
  if (press.action === 'all-options') {
    const index = line.buttons.findIndex(b => b.press === press)

    return { events: [{ type: 'show-options', id: press.id }], patch: { focus: { rowId: line.id, index } } }
  }
  if (press.action === 'resume') {
    const { stop } = screen
    const isSending = ui.resuming?.stopAt === stop?.at
    if (!stop || isSending) return {}

    return { patch: { focus: null, resuming: { stopAt: stop.at }, resumeFailure: null }, press }
  }
  if (!isPrPress(press) && press.action === 'type')
    return { events: [{ type: 'open-field', id: line.id }], patch: { focus: null } }
  if (!isPrPress(press) && press.action === 'discard')
    return { events: [{ type: 'close-field', id: line.id, isDiscard: true }], patch: { focus: null } }

  const keepsButtons = button.kind === 'local'
  const focus = keepsButtons ? { rowId: line.id, index: line.buttons.indexOf(button), press } : null

  return { events: [{ type: 'press', press, by: 'key' }], patch: { focus } }
}

/** The keys omp's own editor adds a new line with, by default. */
const NEW_LINE_KEYS = ['shift+enter', 'ctrl+j']

function typingKey(ui: PanelUi, line: Line | undefined, id: string, key: string, text: string | undefined): KeyPlan {
  const draft = ui.drafts[id]?.text ?? ''
  const edit = (next: string): KeyPlan => ({ events: [{ type: 'edit-draft', id, text: next }] })
  const isDiscard = line?.row ? fieldExit(line.row) === 'discard' : false
  if (key === 'escape') return { events: [{ type: 'close-field', id, isDiscard }] }
  if (key === 'enter') return { events: [{ type: 'press', press: { action: 'type', id, text: draft }, by: 'key' }] }
  if (key === 'backspace') return edit([...draft].slice(0, -1).join(''))
  if (NEW_LINE_KEYS.includes(key)) return edit(`${draft}\n`)
  if (text !== undefined) return edit(draft + drawableText(text.replace(/\r\n?/g, '\n')))

  return {}
}

/** The keys that move to another row or tab and that nobody presses to edit a reply. */
const LEAVING_KEYS = ['up', 'down', 'tab', 'shift+tab']

/** A key while the field the person typed in is lost: only Escape and the leaving keys give the panel its keys back. */
function lostFieldKey(key: string, plan: () => KeyPlan): KeyPlan {
  if (key === 'escape') return { patch: { lostField: null } }
  if (!LEAVING_KEYS.includes(key)) return {}
  const next = plan()

  return { ...next, patch: { ...next.patch, lostField: null } }
}

const isUpKey = (key: string) => key === 'up' || key === 'k'
const isStepKey = (key: string) => isUpKey(key) || key === 'down' || key === 'j'

/**
 * ↑ or ↓ within a selected row taller than the panel. Null when the key changes rows: j and k always do, and an arrow
 * does at the row's first or last line, unless it is the only row.
 */
function rowScrollKey({ rowScroll }: PanelUi, selected: Line | null, key: string, isOnlyRow: boolean): KeyPlan | null {
  const { rowId, up, above } = rowScroll
  const isArrow = key === 'up' || key === 'down'
  if (!isArrow || above === 0 || rowId !== selected?.id) return null
  const to = Math.min(above, Math.max(0, key === 'up' ? up + 1 : up - 1))
  if (to === up && !isOnlyRow) return null

  return { patch: { rowScroll: { ...rowScroll, up: to } } }
}

function rowTabKey(screen: PanelScreen, ui: PanelUi, lines: Line[], selected: Line | null, key: string, now: number) {
  const tabLine = lines.find(l => l.isTabButtons && l.buttons.some(b => b.key === key))
  const tabButton = tabLine?.buttons.find(b => b.key === key)
  if (tabLine && tabButton) return activate(screen, ui, tabLine, tabButton)
  if (isStepKey(key)) {
    const ids = lines.filter(l => isSelectable(l) || l.id === selected?.id).map(l => l.id)
    const scroll = rowScrollKey(ui, selected, key, ids.length === 1)
    if (scroll) return scroll
    return ids.length > 0 ? { events: [{ type: 'step', by: isUpKey(key) ? -1 : 1, ids } as UiEvent] } : {}
  }
  if (key === UNDO_KEY) return { events: [{ type: 'undo-key' } as UiEvent] }
  if (!selected) return {}
  if (key === COLLAPSE_KEY && !selected.isTabButtons && isSelectable(selected))
    return { events: [{ type: 'collapse', id: selected.id, isCollapsed: selected.isCollapsed !== true } as UiEvent] }
  if (isShut(selected, ui) && selected.row !== null && key === 'enter')
    return { events: [{ type: 'collapse', id: selected.id, isCollapsed: false } as UiEvent] }
  if (selected.isCollapsed) return {}
  if (isShut(selected, ui)) return key === 'enter' ? { patch: { opened: selected.id } } : {}
  if (selected.buttons.length === 0) return {}
  if (key === 'left' || key === 'right') {
    const index = steppedIndex(focusOf(selected, ui), key === 'left' ? -1 : 1, selected.buttons.length)
    return { patch: { focus: { rowId: selected.id, index } } }
  }
  const button = key === 'enter' ? selected.buttons[focusOf(selected, ui)] : selected.buttons.find(b => b.key === key)
  const isReplyLetter = key !== 'enter' && button?.press.action === 'type'
  if (!button || (!isReplyLetter && isGuardedPress(ui, ui.tab, selected.id, 'key', now))) return {}

  return activate(screen, ui, selected, button)
}

/** The press of Install or Don't install when `key` is its hotkey and the question asks, on any tab. */
function herdrAnswerOf(screen: PanelScreen, key: string): LocalPress | null {
  const button = HERDR_ASK_BUTTONS.find(a => a.hotkey === key)
  if (screen.herdrAsk?.is !== 'asking' || !button) return null

  return { action: 'herdr-ask', isYes: button.isYes }
}

function planKey(screen: PanelScreen, ui: PanelUi, lines: Line[], selected: Line | null, key: string, now: number) {
  const answer = herdrAnswerOf(screen, key)
  if (answer) return { patch: { focus: null }, press: answer } as KeyPlan
  const shown = shownTabs()
  const isTabKey = key === 'tab' || key === 'shift+tab' || shown.some(t => t.hotkey === key)
  if (key === '?' || (ui.isHelpShown && key === 'escape'))
    return {
      events: [{ type: 'show-help', isShown: key === '?' && !ui.isHelpShown } as UiEvent],
      patch: { pageTop: 0 },
    }
  if (key === 'escape') return { close: true } as KeyPlan
  const isPage = !isRowTab(ui.tab)
  if (isPage && !ui.isHelpShown) {
    const page = pageKey(screen, ui, key)
    if (page) return page
  }
  if (ui.isHelpShown && !isTabKey && !isStepKey(key)) return {}
  if ((ui.isHelpShown || isPage) && isStepKey(key))
    return { patch: { pageTop: Math.max(0, ui.pageTop + (isUpKey(key) ? -1 : 1)) } }
  const tabs = shown.map(t => t.id)
  const picked =
    key === 'tab' || key === 'shift+tab'
      ? tabs[steppedIndex(tabs.indexOf(ui.tab), key === 'tab' ? 1 : -1, tabs.length)]
      : shown.find(t => t.hotkey === key)?.id
  if (picked)
    return {
      events: [{ type: 'show-tab', tab: picked } as UiEvent],
      patch: { pageTop: 0, pageReveal: isRowTab(picked) ? null : (true as const) },
    }
  if (key === FOLD_ALL_KEY) return { events: [{ type: 'fold-all', isOpening: null } as UiEvent] }
  if (isPage) return {}
  const plan: KeyPlan = rowTabKey(screen, ui, lines, selected, key, now)
  const actsOnHiddenRow =
    ui.rowScroll.undoHidesSelection && !isStepKey(key) && key !== UNDO_KEY && (plan.events || plan.press || plan.patch)
  if (actsOnHiddenRow) return { patch: { focus: null } }
  // The drawn line becomes the cursor's row first, so the controller acts on the row the person sees.
  const isPinned = selected === null || selected.id === cursorOf(ui)
  const pin: UiEvent[] = isPinned ? [] : [{ type: 'select', tab: ui.tab, id: selected.id, by: 'key' }]

  return { ...plan, events: [...pin, ...(plan.events ?? [])] }
}

/**
 * Applies one key. `key` is the parsed key name, as pi-tui's `parseKey` gives it. `text` is the printable text the
 * key types, which only a reply field reads. A key that sends no event still counts as the person using the list. Any
 * key but ↑ and ↓ takes a scrolled row back to its buttons.
 */
export function handleKey(screen: PanelScreen, ui: PanelUi, key: string, now: number, text?: string): KeyResult {
  const shown = withUnshownChanges(screen, ui)
  const lines = linesOf(entriesOf(shown, ui, ui.tab, now))
  const typingLine = lines.find(l => l.id === ui.typing)
  const planned = (): KeyPlan => planKey(shown, ui, lines, selectedLine(lines, ui), key, now)
  const plan: KeyPlan =
    ui.typing !== null
      ? typingKey(ui, typingLine, ui.typing, key, text)
      : ui.lostField !== null
        ? lostFieldKey(key, planned)
        : planned()
  const events = plan.events && plan.events.length > 0 ? plan.events : [{ type: 'list-input' } as UiEvent]
  const result = applyEvents(screen, ui, events, now)
  const local = plan.patch ?? {}
  const pressed = result.ui.pressesOut[ui.nextPressId]
  const isUndo = pressed?.action === 'undo' || pressed?.action === 'pr-undo'
  const keepsUndo =
    !plan.patch &&
    !plan.press &&
    events.every(e => e.type === 'list-input' || e.type === 'select' || e.type === 'undo-key')
  const undoId = isUndo ? pressed.rowId : keepsUndo ? ui.rowScroll.undoId : null
  const rowScroll = local.rowScroll ?? { ...ui.rowScroll, up: 0 }

  return {
    ...result,
    ui: { ...result.ui, ...local, rowScroll: { ...rowScroll, undoId } },
    ...(plan.press ? { press: plan.press } : {}),
    ...(plan.close ? { close: true as const } : {}),
  }
}

/**
 * A key on the Status page, or null when the page leaves it to the panel. While a target has a press, j and k move the
 * selection between those targets and up and down still scroll. Enter and the buttons' keys press the selected
 * target's. View shows Asks, a goal button that types opens the goal's field with its text, and the rest are presses.
 */
function pageKey(screen: PanelScreen, ui: PanelUi, key: string): KeyPlan | null {
  const isUnfolded = (id: string) => ui.statusUnfolded.includes(id)
  const rows = stepsKeyRows(screen.view, isUnfolded, true)
  const row = stepsSelected(rows, ui.statusSelection)
  if (!row) return null
  const select = (id: string): UiEvent => ({ type: 'select', tab: 'overview', id, by: 'key' })
  if (key === 'j' || key === 'k') {
    const at = rows.findIndex(r => r.id === row.id)
    const to = rows[steppedIndex(at, key === 'k' ? -1 : 1, rows.length)]
    if (!to) return null

    return { events: [select(to.id)], patch: { focus: null, pageReveal: to.id } }
  }
  const { keys } = row
  if (key === 'left' || key === 'right') {
    const index = steppedIndex(pageFocus(row, ui), key === 'left' ? -1 : 1, keys.length)

    return { events: [select(row.id)], patch: { focus: { rowId: row.id, index } } }
  }
  const pressed = key === 'enter' ? keys[pageFocus(row, ui)] : keys.find(k => k.hotkey === key)
  if (!pressed) return null
  const { press } = pressed
  if (press.action === 'resume') {
    const { stop } = screen.view.steps
    const isSending = !stop || ui.resuming?.stopAt === stop.at
    if (isSending) return {}

    return {
      events: [select(row.id)],
      patch: { focus: null, resuming: { stopAt: stop.at }, resumeFailure: null },
      press,
    }
  }
  if (press.action === 'show-row') return { events: [{ type: 'show-row', tab: press.tab, id: press.id, by: 'key' }] }
  if (press.action === 'toggle-fold')
    return { events: [select(row.id), { type: 'status-fold', id: press.foldId, isOpen: !isUnfolded(press.foldId) }] }
  if (press.action === 'type-goal')
    return {
      events: [select(row.id), { type: 'open-field', id: GOAL_KEYS_ID, seed: press.text }],
      patch: { focus: null },
    }
  if (press.action === 'type-choice')
    return {
      events: [select(row.id), { type: 'open-field', id: press.id }],
      patch: { focus: null, pageReveal: row.id },
    }

  if (press.action === 'undo')
    return {
      events: [select(row.id), { type: 'press', press: { action: 'undo', id: press.id }, by: 'key' }],
      patch: { focus: null, pageReveal: row.id },
    }

  if (press.action === 'pr-ask-review')
    return {
      events: [select(row.id), { type: 'press', press, by: 'key' }],
      patch: { focus: null, pageReveal: row.id },
    }

  // The goal's buttons change with the press, so the goal's place keeps the selection: Undo after Remove.
  const isGoalPress = press.action === 'remove-goal' || press.action === 'restore-goal'
  if (!isGoalPress) return null

  return {
    events: [select(GOAL_KEYS_ID), { type: 'press', press: { action: press.action, id: GOAL_KEYS_ID }, by: 'key' }],
    patch: { focus: null, pageReveal: GOAL_KEYS_ID },
  }
}
