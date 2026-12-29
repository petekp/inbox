import { listWaits, openOnArrival, steppedIndex, type RowWait } from './action-plan'
import { turnsAgain } from './click-run'
import { foldAllOn } from './fold-all'
import { prMarkId, prRowWaits } from './pr-rows'
import { openPrViews } from './pr-views'
import { allRows, type RowView } from './rows'
import type { SessionView } from './session-view'
import { readFoldOfReply } from './steps-note'
import { isRowTab, type ShownTab } from './tabs'
import { FOLD_QUIET_MS, PRESS_GUARD_MS, SETTLED_MS, writingOn } from './timing'
import {
  ROW_TAB_IDS,
  type InputKind,
  type UiCommand,
  type UiCursor,
  type UiState,
  type UiStep,
  withCommands,
} from './ui-controller-types'
import { isReplyTaken } from './ui-controller-sent-reply'
import type { Tab } from '../../types'

const opensFor = (r: RowWait) => r.isWaiting && !r.isCollapsed

/**
 * The rows handed off to the agent, whose reply waits on it. A row whose reply press is still out is left out until the
 * host takes the reply, so it stays open to show that press.
 */
function handedOffIds(ui: UiState, view: SessionView): string[] {
  const replying = new Set(Object.values(ui.pressesOut).flatMap(p => (p.isReply ? [p.rowId] : [])))
  const isWaitingOnHost = (r: RowView) => replying.has(r.id) && !isReplyTaken(ui, view, r)

  return allRows(view).flatMap(r => (r.state.is === 'handedOff' && !isWaitingOnHost(r) ? [r.id] : []))
}

/** The view's collapses with the ones the person made that the view does not show yet. */
function savedCollapsedOf(ui: UiState, view: SessionView): Set<string> {
  const collapsed = new Set(view.collapsed)
  for (const [id, c] of Object.entries(ui.collapses)) {
    if (c.isCollapsed) collapsed.add(id)
    else collapsed.delete(id)
  }

  return collapsed
}

/**
 * The rows that draw collapsed: the person's collapses, and each row whose reply waits on the agent, so it draws its
 * title and the reply's line until the person opens it. A row whose field is open stays open.
 */
export function collapsedOf(ui: UiState, view: SessionView): string[] {
  const collapsed = savedCollapsedOf(ui, view)
  const shownOpen = [ui.handOffOpened?.id, writingOn(ui)]
  for (const id of handedOffIds(ui, view)) if (!shownOpen.includes(id)) collapsed.add(id)

  return [...collapsed]
}

/** The rows `tab` lists in drawn order, whether each waits, and whether the person collapsed it. */
export function tabWaits(ui: UiState, view: SessionView, tab: Tab): RowWait[] {
  const collapsed = collapsedOf(ui, view)
  if (tab === 'prs') return prRowWaits(openPrViews(view.prs.drawn), view.lastActions, collapsed)

  return listWaits({ ...view, collapsed })[tab]
}

/** Whether the person used the list within the last `FOLD_QUIET_MS`. A resting pointer counts only until then. */
export function isListInUse(ui: UiState, now: number): boolean {
  return ui.listInput !== null && now - ui.listInput.last < FOLD_QUIET_MS
}

/** The row `tab`'s cursor is on: the picked row, else the first that waits. */
export function selectedOf(ui: UiState, view: SessionView, tab: ShownTab): string | null {
  if (!isRowTab(tab)) return ui.statusSelection
  const cursor = ui.selection[tab]

  return cursor.id ?? tabWaits(ui, view, tab).find(opensFor)?.id ?? null
}

/** The row `tab` draws open: the cursor's row, unless the person collapsed it. */
export function openRowOf(ui: UiState, view: SessionView, tab: ShownTab): string | null {
  if (!isRowTab(tab)) return null
  const id = selectedOf(ui, view, tab)

  return id !== null && !collapsedOf(ui, view).includes(id) ? id : null
}

/** Whether row `id` is inside the guard of the click or key that opened it. Its buttons draw dim while it is. */
export function isGuardedRow(ui: UiState, tab: ShownTab, id: string, now: number): boolean {
  if (!isRowTab(tab)) return false
  const { id: cursorId, guard } = ui.selection[tab]

  return cursorId === id && guard !== null && now < guard.at + PRESS_GUARD_MS
}

/**
 * Whether a press by `by` on row `id` falls inside the guard of the input that opened it. A key press also does just
 * after the person's own press moved the cursor to the row.
 */
export function isGuardedPress(ui: UiState, tab: ShownTab, id: string, by: InputKind, now: number): boolean {
  if (!isRowTab(tab)) return false
  const { id: cursorId, guard, pressMovedAt } = ui.selection[tab]
  const isJustMoved = pressMovedAt !== undefined && now < pressMovedAt + PRESS_GUARD_MS
  const isKeyHeld = by === 'key' && cursorId === id && isJustMoved

  return isKeyHeld || (isGuardedRow(ui, tab, id, now) && guard?.by === by)
}

/** `isGuardedPress` for row `id`'s title, which takes a click when the last one was on that title too. */
export function isGuardedTitle(ui: UiState, tab: ShownTab, id: string, by: InputKind, now: number): boolean {
  if (!isRowTab(tab)) return false
  const isClickAgain = by === 'click' && turnsAgain(ui.selection[tab].guard?.startedOn ?? null, id)

  return !isClickAgain && isGuardedPress(ui, tab, id, by, now)
}

/**
 * `ui` with `tab`'s cursor at `cursor`. A handed-off row the person opened folds again once the cursor leaves it, and a
 * row they replied on no longer moves the cursor. A look whose clicks carry a count keeps no click guard, so two
 * separate clicks both act however quick they are.
 */
export const withCursor = (ui: UiState, tab: Tab, cursor: UiCursor): UiState => {
  const opened = ui.handOffOpened ?? null
  const repliedOn = ui.repliedOn ?? null
  const isLeft = opened !== null && opened.tab === tab && opened.id !== cursor.id
  const isReplyLeft = repliedOn !== null && repliedOn.tab === tab && repliedOn.id !== cursor.id
  const isSecondClickDropped = cursor.guard?.by === 'click' && ui.config.countsClicks
  const guard = isSecondClickDropped ? null : cursor.guard
  const selection = { ...ui.selection, [tab]: { ...cursor, guard } }

  return { ...ui, selection, handOffOpened: isLeft ? null : opened, repliedOn: isReplyLeft ? null : repliedOn }
}

/** `next` with the cursor on row `id` while `ui` has none, so no other row opens in its place. */
export function withCursorKeptOn(next: UiState, ui: UiState, view: SessionView, id: string): UiState {
  if (!isRowTab(ui.tab) || ui.selection[ui.tab].id !== null) return next
  const index = tabWaits(ui, view, ui.tab).findIndex(r => r.id === id)

  return index < 0 ? next : withCursor(next, ui.tab, { id, index, guard: null })
}

/** The first row that opens at or after `index`, else the nearest before it. */
function waitingFrom(waits: RowWait[], index: number): { id: string | null; index: number } {
  const opening = waits.flatMap((r, i) => (opensFor(r) ? [{ id: r.id, index: i }] : []))

  return opening.find(r => r.index >= index) ?? opening.filter(r => r.index < index).pop() ?? { id: null, index: -1 }
}

/** Whether the person's own press closed row `id`: a press on it is out, or one was saved within `SETTLED_MS`. */
function isClosedByPerson(ui: UiState, view: SessionView, id: string, now: number): boolean {
  const lastAt = view.lastActions[id]?.at

  return Object.values(ui.pressesOut).some(p => p.rowId === id) || (lastAt !== undefined && lastAt >= now - SETTLED_MS)
}

/**
 * `ui` with `tab`'s cursor moved off row `closedId`, from `index`, and the reveal the shown tab needs. When a click
 * closed the row or sent its reply, the row the cursor moves to is guarded, so a double click does not land on it. When
 * any press of the person's did, that row also holds off keys, so a second key press does not answer it.
 */
function movedOff(ui: UiState, view: SessionView, tab: Tab, closedId: string, index: number, now: number): UiStep {
  const next = waitingFrom(tabWaits(ui, view, tab), index)
  const isClosedByClick = Object.values(ui.pressesOut).some(p => p.rowId === closedId && p.by === 'click')
  const isRepliedByClick = ui.repliedOn?.id === closedId && ui.repliedOn.by === 'click'
  const guard = isClosedByClick || isRepliedByClick ? { by: 'click' as const, at: now } : null
  const isMovedByPress = ui.repliedOn?.id === closedId || isClosedByPerson(ui, view, closedId, now)
  const cursor: UiCursor = { ...next, guard, ...(isMovedByPress ? { pressMovedAt: now } : {}) }
  const moved = withCursor(ui, tab, cursor)
  const isShown = ui.tab === tab && next.id !== null

  return withCommands(
    moved,
    ...(isShown ? [{ kind: 'reveal', tab, id: next.id as string, closedId } as UiCommand] : []),
  )
}

/**
 * Moves the cursor off the row the person replied on once the host takes the reply, to the row a close would open. A
 * read moves it off a row that stops waiting, but a row handed off before this reply had already stopped.
 */
export function moveOnFromReply(ui: UiState, view: SessionView, now: number): UiStep {
  const repliedOn = ui.repliedOn ?? null
  if (repliedOn === null || !handedOffIds(ui, view).includes(repliedOn.id)) return withCommands(ui)
  const { tab, id } = repliedOn
  const index = tabWaits(ui, view, tab).findIndex(r => r.id === id)

  return movedOff(ui, view, tab, id, index, now)
}

/** Whether the person moved the cursor, opened a field or pressed something since the reply still out on row `id`. */
const hasMovedSinceReply = (ui: UiState, id: string): boolean =>
  ui.repliedOn?.id !== id && Object.values(ui.pressesOut).some(p => p.isReply && p.rowId === id)

/**
 * Each row tab's cursor after a read: it follows its row's place, moves off a row that left or stopped waiting, and
 * takes the row `openOnArrival` picks for the rows that arrived. A close by the agent waits while the list is in use.
 * A row with its field open keeps the cursor. So does a held row whose field closed, until a new waiting row arrives.
 */
export function readCursors(
  ui: UiState,
  view: SessionView,
  added: Partial<Record<Tab, string[]>>,
  now: number,
): UiStep {
  const opened = ui.handOffOpened ?? null
  const isOpenedDone = opened !== null && !handedOffIds(ui, view).includes(opened.id)
  let step = settleHeldClose(isOpenedDone ? { ...ui, handOffOpened: null } : ui, view, now)
  for (const tab of ROW_TAB_IDS) {
    const waits = tabWaits(step.ui, view, tab)
    const cursor = step.ui.selection[tab]
    const index = cursor.id === null ? -1 : waits.findIndex(r => r.id === cursor.id)
    // A cursor whose id was never among the tab's rows rests on a line only the look draws, such as omp's fold lines.
    const wasOnRow = cursor.index >= 0
    const isGone = cursor.id !== null && wasOnRow && index < 0
    const wasWaiting = cursor.id !== null && (step.ui.waitingSeen[tab] ?? []).includes(cursor.id)
    const hasStopped = !isGone && wasWaiting && waits[index]?.isWaiting === false
    const isFieldOpen = cursor.id !== null && writingOn(step.ui) === cursor.id
    const isHeldForReply = cursor.id !== null && allRows(view).some(r => r.id === cursor.id && r.state.is === 'held')
    let next = step.ui
    let commands = step.commands
    const isBackOnReply = hasStopped && cursor.id !== null && hasMovedSinceReply(step.ui, cursor.id)
    if ((isGone || hasStopped) && !isFieldOpen && !isHeldForReply && !isBackOnReply && cursor.id !== null) {
      const isHeld = hasStopped && !isClosedByPerson(next, view, cursor.id, now) && isListInUse(next, now)
      if (isHeld) next = { ...next, heldClose: { ...next.heldClose, [tab]: cursor.id } }
      else {
        const moved = movedOff(next, view, tab, cursor.id, isGone ? cursor.index : index, now)
        next = moved.ui
        commands = [...commands, ...moved.commands]
      }
    } else if (index >= 0 && index !== cursor.index) next = withCursor(next, tab, { ...cursor, index })
    const picked = next.selection[tab].id
    const isOpenRowUnseen = picked === null && next.shownSince === null
    const isPickedFieldOpen = picked !== null && writingOn(next) === picked
    const arrived = isOpenRowUnseen || isPickedFieldOpen ? null : openOnArrival(waits, picked, added[tab] ?? [])
    if (arrived !== null)
      next = withCursor(next, tab, { id: arrived, index: waits.findIndex(r => r.id === arrived), guard: null })
    next = { ...next, waitingSeen: { ...next.waitingSeen, [tab]: waits.filter(r => r.isWaiting).map(r => r.id) } }
    step = { ui: next, commands }
  }

  return step
}

const without = <K extends string, V>(byKey: Partial<Record<K, V>>, key: K): Partial<Record<K, V>> => {
  const { [key]: _gone, ...rest } = byKey
  return rest as Partial<Record<K, V>>
}

/** Applies each close by the agent that waited, once the list is quiet or the row is gone. */
export function settleHeldClose(ui: UiState, view: SessionView, now: number): UiStep {
  let step = withCommands(ui)
  for (const tab of ROW_TAB_IDS) {
    const id = step.ui.heldClose[tab]
    if (id === undefined) continue
    const cleared = { ...step.ui, heldClose: without(step.ui.heldClose, tab) }
    const cursor = step.ui.selection[tab]
    const waits = tabWaits(step.ui, view, tab)
    const index = waits.findIndex(r => r.id === id)
    const isStillWaiting = waits[index]?.isWaiting === true
    if (cursor.id !== id || isStillWaiting) step = { ui: cleared, commands: step.commands }
    else if (index < 0 || !isListInUse(step.ui, now)) {
      const moved = movedOff(cleared, view, tab, id, index >= 0 ? index : cursor.index, now)
      step = { ui: moved.ui, commands: [...step.commands, ...moved.commands] }
    }
  }

  return step
}

/**
 * Selects row `id` on `tab`. A click starts the guard, where `withCursor` keeps one. Selecting another row closes an open
 * field or points page; the draft stays.
 */
export function selectRow(
  ui: UiState,
  view: SessionView,
  tab: ShownTab,
  id: string | null,
  by: InputKind | null,
  now: number,
): UiState {
  if (!isRowTab(tab)) return { ...ui, statusSelection: id }
  const index = id === null ? -1 : tabWaits(ui, view, tab).findIndex(r => r.id === id)
  const guard = by === 'click' ? { by, at: now } : null
  const typing = ui.typing !== null && ui.typing !== id ? null : ui.typing
  const pointsPage = ui.pointsPage?.id === id ? ui.pointsPage : null
  const heldClose = without(ui.heldClose, tab)

  return { ...withCursor(ui, tab, { id, index, guard }), typing, pointsPage, heldClose }
}

/**
 * Where j or k starts from while the cursor is on a PR's block, which most looks leave out of `ids`: between the rows
 * drawn before the block's own rows and those drawn after its title. Null while the cursor is on no open PR's block.
 */
function stepStartOnPr(view: SessionView, id: string, by: 1 | -1, ids: string[]): number | null {
  const prs = openPrViews(view.prs.drawn)
  const at = prs.findIndex(pr => prMarkId(pr.ref) === id)
  if (at < 0) return null
  const rowsOf = (views: typeof prs) => new Set(prRowWaits(views, view.lastActions).map(r => r.id))
  const [before, after] = [rowsOf(prs.slice(0, at)), rowsOf(prs.slice(at))]
  const firstAfter = ids.findIndex(x => after.has(x))
  const gap = firstAfter >= 0 ? firstAfter : ids.findLastIndex(x => before.has(x)) + 1

  return by === 1 ? gap - 1 : gap
}

/** j or k: the next or previous id in the look's own selectable order. */
export function stepSelection(ui: UiState, view: SessionView, by: 1 | -1, ids: string[], now: number): UiState {
  const selected = selectedOf(ui, view, ui.tab) ?? ''
  const listedAt = ids.indexOf(selected)
  const at = listedAt < 0 ? (stepStartOnPr(view, selected, by, ids) ?? listedAt) : listedAt
  const next = steppedIndex(at, by, ids.length)

  const id = ids[next]

  return id === undefined ? ui : selectRow(ui, view, ui.tab, id, 'key', now)
}

const revealOf = (tab: Tab, id: string): UiCommand => ({ kind: 'reveal', tab, id, closedId: null, isOpening: true })

/**
 * Records a collapse the person made, pins the cursor so no other row opens, and closes the row's field. A row whose
 * reply waits on the agent opens or folds for as long as the cursor stays on it, and saves nothing. Collapsing the row
 * of a reply still on its way counts as a move, so the cursor stays once the host takes the reply.
 */
export function collapseRow(ui: UiState, view: SessionView, id: string, isCollapsed: boolean, now: number): UiStep {
  const tab = ui.tab
  const isHandedOff = isRowTab(tab) && handedOffIds(ui, view).includes(id)
  if (isHandedOff && !savedCollapsedOf(ui, view).has(id)) {
    const opened = isCollapsed ? null : { tab, id }
    return withCommands({ ...ui, handOffOpened: opened, typing: isCollapsed && ui.typing === id ? null : ui.typing })
  }
  let next: UiState = { ...ui, collapses: { ...ui.collapses, [id]: { isCollapsed, at: now } } }
  if (isCollapsed && next.repliedOn?.id === id) next = { ...next, repliedOn: null }
  if (isHandedOff && isRowTab(tab)) next = { ...next, handOffOpened: isCollapsed ? null : { tab, id } }
  if (isCollapsed && next.typing === id) next = { ...next, typing: null }
  if (isCollapsed && selectedOf(ui, view, tab) === id) next = withCursorKeptOn(next, ui, view, id)

  return withCommands(next, { kind: 'save-collapse', id, isCollapsed })
}

/** Folds or opens a row as `collapseRow` does, and brings a row it opens into view. */
export function foldRow(ui: UiState, view: SessionView, id: string, isCollapsed: boolean, now: number): UiStep {
  const next = collapseRow(ui, view, id, isCollapsed, now)
  return isCollapsed || !isRowTab(ui.tab) ? next : withCommands(next.ui, ...next.commands, revealOf(ui.tab, id))
}

/** `selectRow` for a press on the row's own title, which the guard notes. */
function selectByTitle(ui: UiState, view: SessionView, tab: Tab, id: string, by: InputKind, now: number): UiState {
  const next = selectRow(ui, view, tab, id, by, now)
  const cursor = next.selection[tab]
  if (cursor.guard === null) return next

  return withCursor(next, tab, { ...cursor, guard: { ...cursor.guard, startedOn: id } })
}

/** A press on a row's title: it expands a collapsed row, selects another row, and collapses the open one. */
export function titlePress(ui: UiState, view: SessionView, id: string, by: InputKind, now: number): UiStep {
  const tab = ui.tab
  if (!isRowTab(tab)) return withCommands(ui)
  if (collapsedOf(ui, view).includes(id)) {
    const expanded = foldRow(ui, view, id, false, now)
    return { ...expanded, ui: selectByTitle(expanded.ui, view, tab, id, by, now) }
  }
  if (selectedOf(ui, view, tab) !== id)
    return withCommands(selectByTitle(ui, view, tab, id, by, now), revealOf(tab, id))

  return isGuardedTitle(ui, tab, id, by, now) ? withCommands(ui) : collapseRow(ui, view, id, true, now)
}

const withOnly = <T>(list: readonly T[], x: T, isIn: boolean): T[] =>
  isIn ? (list.includes(x) ? [...list] : [...list, x]) : list.filter(y => y !== x)

/**
 * Opens or folds a Status fold, or turns it when `isOpen` is null. The note a reply holds open takes its later form with
 * it, so a note the person folds stays folded once the reply is done.
 */
export function setStatusFold(ui: UiState, id: string, isOpen: boolean | null): UiState {
  const isListed = isOpen ?? !ui.statusUnfolded.includes(id)
  const pressed = withOnly(ui.statusUnfolded, id, isListed)
  const readForm = readFoldOfReply(id)

  return { ...ui, statusUnfolded: readForm === null ? pressed : withOnly(pressed, readForm, !isListed) }
}

/**
 * Opens or folds every fold of the shown tab, as `foldAllOn` says. Opening leaves a row whose reply waits on the agent
 * folded, since only one such row opens at a time.
 */
export function foldAll(ui: UiState, view: SessionView, isOpening: boolean | null, now: number): UiStep {
  const drawn = { statusUnfolded: ui.statusUnfolded, collapsed: collapsedOf(ui, view) }
  const change = foldAllOn(view, ui.tab, drawn, isOpening)
  const waiting = handedOffIds(ui, view)
  const collapses = change.collapses.filter(c => c.isCollapsed || !waiting.includes(c.id))
  const start: UiState = { ...ui, statusUnfolded: change.statusUnfolded }

  return collapses.reduce<UiStep>((acc, c) => {
    const next = collapseRow(acc.ui, view, c.id, c.isCollapsed, now)
    return { ui: next.ui, commands: [...acc.commands, ...next.commands] }
  }, withCommands(start))
}
