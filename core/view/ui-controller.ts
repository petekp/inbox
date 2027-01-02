import type { SessionView } from './session-view'
import { GOAL_KEYS_ID } from './status-keys'
import { isSuggestionId } from './suggested-goals'
import { isRowTab } from './tabs'
import { messageEndsAt } from './message-ends'
import { hasTypedWords, hasWords, withListInput, withPointerOnNote } from './timing'
import { dueDemoReplies, expired, nextWakeAt, seenSettled } from './ui-controller-clock'
import {
  closeField,
  editDraft,
  expirePresses,
  holdsOf,
  openField,
  press,
  pressSettled,
  undoKey,
} from './ui-controller-reply'
import { lostCommentsSeed, pointsStep, readPoints } from './ui-controller-points'
import { putOffRow, withPutOffSettled } from './put-off'
import { releasedDrafts } from './ui-controller-sent-drafts'
import { selectRestored } from './ui-controller-restored'
import {
  collapsedOf,
  collapseRow,
  foldAll,
  foldRow,
  moveOnFromReply,
  readCursors,
  selectedOf,
  selectRow,
  setStatusFold,
  settleHeldClose,
  tabWaits,
  titlePress,
  withCursor,
} from './ui-controller-selection'
import { stepSelection } from './ui-controller-step'
import {
  closed,
  follow,
  hasHeldArrivals,
  helpShown,
  inSight,
  isTabLetGo,
  opened,
  readTabs,
  recordTabs,
  shownTab,
  visible,
  withSeenClosed,
} from './ui-controller-tabs'
import {
  withChoiceFieldDrawn,
  withChoiceFieldShown,
  withEmptiedReplyTakenBack,
  withLeftChoiceUnselected,
} from './choice-field'
import {
  listedChoicesTold,
  withChoicesInView,
  withChoicesListed,
  withEmptiedLineShut,
  withNoChoiceShown,
} from './choice-lines'
import { withDecidedReset } from './decided-line'
import {
  chain,
  freshUi,
  MAX_KEPT_UI,
  type UiCommand,
  type UiEvent,
  type UiState,
  type UiStep,
  withCommands,
} from './ui-controller-types'
import type { InputKind, RowNote, Tab } from '../../types'

/** The events the person makes in a look, which count as their use of the list. */
export const PERSON_EVENTS: ReadonlySet<UiEvent['type']> = new Set<UiEvent['type']>([
  'show-tab',
  'show-help',
  'show-row',
  'select',
  'step',
  'title-press',
  'collapse',
  'status-fold',
  'show-options',
  'put-off',
  'fold-all',
  'open-field',
  'edit-draft',
  'close-field',
  'open-points',
  'leave-points',
  'point-show',
  'point-flip',
  'point-ok',
  'point-field',
  'point-spot',
  'point-comment',
  'point-comment-done',
  'press',
  'undo-key',
  'list-input',
])

/** The events that start the look over, after a time it may not have drawn. */
const STARTS_OVER: ReadonlySet<UiEvent['type']> = new Set<UiEvent['type']>(['opened', 'reset', 'demo'])

/** `shown` with row `id`'s options shown or folded, or turned the other way when `isShown` is null. */
function optionsTurned(shown: readonly string[], id: string, isShown: boolean | null): string[] {
  const others = shown.filter(x => x !== id)

  return (isShown ?? others.length === shown.length) ? [...others, id] : others
}

/** The demo switched on or off: the look starts over as it opens, and keeps drafts, discards and every fold but the choices'. */
function resetUi(ui: UiState, now: number): UiState {
  const fresh = freshUi(ui.config, ui.tab)

  return {
    ...fresh,
    host: ui.host,
    isVisible: ui.isVisible,
    shownSince: ui.shownSince === null ? null : now,
    isOpening: ui.shownSince !== null,
    nextPressId: ui.nextPressId,
    drafts: ui.drafts,
    discarded: ui.discarded,
    statusUnfolded: withDecidedReset(ui.statusUnfolded),
    optionsShown: ui.optionsShown,
    ...(ui.putOff && { putOff: ui.putOff }),
  }
}

/** `ui` with what the person typed in the real inbox, without what they typed on the sample. */
export function withoutDemo(ui: UiState): UiState {
  return ui.beforeDemo ? { ...ui, typing: null, pointsPage: null, ...ui.beforeDemo, beforeDemo: null } : ui
}

/** Starts the look over on the sample, or on the real inbox. Neither shows what the person typed on the other. */
function demoShown(ui: UiState, isShown: boolean, now: number): UiState {
  const real = withoutDemo(ui)
  if (!isShown) return { ...resetUi(real, now), sentReplies: real.sentReplies }
  const { drafts, discarded, sentReplies } = real

  return { ...resetUi(real, now), drafts: {}, discarded: {}, beforeDemo: { drafts, discarded, sentReplies } }
}

/** The state to go on from after a reload or a page swap. No press's answer or timer survives one. */
export function restoredUi(ui: UiState): UiState {
  return {
    ...withNoChoiceShown(ui),
    pressesOut: {},
    demoReplies: [],
    heldArrivals: {},
    heldClose: {},
    handOffOpened: null,
    repliedOn: null,
    isOpening: false,
    opensOnAsks: false,
    leftAt: ui.leftAt ?? null,
  }
}

function read(ui: UiState, view: SessionView, host: UiState['host'], now: number): UiStep {
  const recorded = recordTabs(withEmptiedLineShut(withPutOffSettled(ui, view), view), view, host, now)
  const settled = expired(releasedDrafts(expirePresses(recorded.ui, view, now), view, now), view, now)
  const start = { ...settled, undoSeen: seenSettled(settled, view, now) }

  return chain(
    withCommands(start),
    next => readCursors(next, view, recorded.added, now),
    next => readTabs(next, view, recorded.added, now),
    next => selectRestored(next, view, now),
    next => withCommands(readPoints(next, view, now)),
  )
}

/** The work that comes due on the clock. It runs after every event, so a due time an event passes is not lost. */
function due(step: UiStep, view: SessionView, now: number): UiStep {
  return chain(
    { ...step, ui: withSeenClosed(expired(expirePresses(step.ui, view, now), view, now), view, now) },
    next => withCommands(withChoiceFieldDrawn(next, view)),
    next => moveOnFromReply(next, view, now),
    next => settleHeldClose(next, view, now),
    next => (hasHeldArrivals(next) ? follow(next, view, {}, now) : withCommands(next)),
    next => dueDemoReplies(next, now),
  )
}

const heldKeys = (ui: UiState, now: number) => {
  const holds = holdsOf(ui, now)
  return JSON.stringify([
    Object.keys(holds.replies).sort(),
    holds.drafted?.toSorted(),
    Object.keys(holds.discarded).sort(),
  ])
}

/** Asks for a read when the event changed which rows the look holds, so the view drops or keeps them. */
function withHoldsRead(before: UiState, step: UiStep, now: number): UiStep {
  const isChanged = heldKeys(before, now) !== heldKeys(step.ui, now)
  const hasRead = step.commands.some(c => c.kind === 'read')

  return isChanged && !hasRead ? { ...step, commands: [...step.commands, { kind: 'read' }] } : step
}

function showRow(ui: UiState, view: SessionView, tab: Tab, id: string, by: InputKind, now: number): UiStep {
  const shown = shownTab(ui, tab, now)
  const isCollapsed = collapsedOf(shown, view).includes(id)
  const opened = isCollapsed ? collapseRow(shown, view, id, false, now) : withCommands(shown)
  const index = tabWaits(opened.ui, view, tab).findIndex(r => r.id === id)
  const selected = withCursor(opened.ui, tab, { id, index, guard: { by, at: now } })
  const commands: UiCommand[] = [
    ...opened.commands,
    { kind: 'tab-shown', tab, startsOver: false },
    { kind: 'reveal', tab, id, closedId: null },
  ]

  return withCommands(selected, ...commands)
}

function step(ui: UiState, view: SessionView, by: 1 | -1, ids: string[], now: number): UiStep {
  const next = stepSelection(ui, view, by, ids, now)
  const id = selectedOf(next, view, next.tab)
  const tab = next.tab

  return isRowTab(tab) && id !== null
    ? withCommands(next, { kind: 'reveal', tab, id, closedId: null })
    : withCommands(next)
}

/**
 * Turns a Status fold. A press on another suggested goal also closes the goal's field while it holds only the words Edit
 * put there, which name the goal the page led with before.
 */
function foldStatus(ui: UiState, view: SessionView, id: string, isOpen: boolean | null, now: number): UiStep {
  const folded = setStatusFold(ui, id, isOpen)
  const draft = ui.drafts[GOAL_KEYS_ID]
  const isGoalTyped = draft !== undefined && hasTypedWords(draft)
  const isFieldOutdated = isSuggestionId(id) && ui.typing === GOAL_KEYS_ID && !isGoalTyped

  return isFieldOutdated ? closeField(folded, view, GOAL_KEYS_ID, false, now) : withCommands(folded)
}

function handle(ui: UiState, view: SessionView, e: UiEvent, now: number): UiStep {
  switch (e.type) {
    case 'opened':
      return withCommands(opened(e.leftAt === undefined ? ui : { ...ui, leftAt: e.leftAt }, now))
    case 'closed':
      return withCommands(closed(ui, now))
    case 'reset':
      return withCommands({ ...resetUi(ui, now), sentReplies: ui.sentReplies })
    case 'demo':
      return withCommands(demoShown(ui, e.isShown, now))
    case 'read':
      return read(ui, view, e.host, now)
    case 'visible':
      return inSight(visible(ui, e.isVisible, now), view, now)
    case 'show-tab':
      return withCommands(shownTab(ui, e.tab, now), { kind: 'tab-shown', tab: e.tab, startsOver: false })
    case 'show-help':
      return withCommands(helpShown(ui, e.isShown, now))
    case 'show-row':
      return showRow(ui, view, e.tab, e.id, e.by, now)
    case 'select':
      return withCommands(selectRow(ui, view, e.tab, e.id, e.by, now))
    case 'step':
      return step(ui, view, e.by, e.ids, now)
    case 'title-press':
      return titlePress(ui, view, e.id, e.by, now)
    case 'collapse':
      return foldRow(ui, view, e.id, e.isCollapsed, now)
    case 'status-fold':
      return foldStatus(ui, view, e.id, e.isOpen, now)
    case 'show-options':
      return withCommands({ ...ui, optionsShown: optionsTurned(ui.optionsShown, e.id, e.isShown ?? null) })
    case 'put-off':
      return putOffRow(ui, view, e.id, e.by, now)
    case 'fold-all':
      return foldAll(ui, view, e.isOpening, now)
    case 'open-field':
      return openField(withChoiceFieldShown(ui, e.id), view, e.id, e.seed ?? lostCommentsSeed(ui, view, e.id), now)
    case 'edit-draft':
      return withEmptiedReplyTakenBack(withCommands(editDraft(ui, e.id, e.text, now)), view, e.id, now)
    case 'close-field':
      return withEmptiedReplyTakenBack(closeField(ui, view, e.id, e.isDiscard, now), view, e.id, now)
    case 'open-points':
    case 'leave-points':
    case 'point-show':
    case 'point-flip':
    case 'point-ok':
    case 'point-field':
    case 'point-spot':
    case 'point-comment':
    case 'point-comment-done':
      return pointsStep(ui, view, e, now)
    case 'press':
      return press(ui, view, e.press, e.by, now)
    case 'undo-key':
      return undoKey(ui, view, now)
    case 'press-settled':
      return pressSettled(ui, view, e.pressId, e.outcome, now)
    case 'list-input':
      return withCommands(ui)
    case 'note-pointer':
      return withCommands({ ...ui, listInput: withPointerOnNote(ui.listInput, e.isOnNote, now) })
    case 'choices-in-view':
      return withCommands(withChoicesInView(ui, e.ids, now))
    case 'tick':
      return withCommands(ui)
  }
}

/**
 * The look's interaction state after `event`, the commands the host runs for it, and when to send the next `tick`. A
 * host builds `view` with `holdsOf` and `notesOf` of `ui`. The Herdr look passes the last one it built, since an event
 * there has no time to build another.
 */
export function reduceUi(
  ui: UiState,
  view: SessionView,
  event: UiEvent,
  now: number,
): UiStep & { nextWakeAt: number | null } {
  const used = PERSON_EVENTS.has(event.type) ? { ...ui, listInput: withListInput(ui.listInput, now) } : ui
  // A look that takes the note and the choices off the page can send no event for the pointer leaving it.
  const isPageLeft = event.type === 'show-tab' || event.type === 'show-help'
  const isNoteGone = isPageLeft || (event.type === 'read' && !view.steps?.note && !view.steps?.decided)
  const isPointerLost = isNoteGone && used.listInput?.isOnNote === true
  const noted = isPointerLost ? { ...used, listInput: withPointerOnNote(used.listInput, false, now) } : used
  const told = STARTS_OVER.has(event.type) ? withCommands(withNoChoiceShown(noted)) : listedChoicesTold(noted, now)
  const handled = chain(told, toldUi => due(handle(toldUi, view, event, now), view, now))
  const step = withHoldsRead(ui, handled, now)
  const next = withChoicesListed(withLeftChoiceUnselected(ui, step.ui, view), view)

  return { ui: next, commands: step.commands, nextWakeAt: nextWakeAt(next, view, now) }
}

export const notesOf = (ui: UiState): Record<string, RowNote> => ui.notes

/** A refused press's text on row `id`, while it shows. */
export function rowErrorOf(ui: UiState, id: string, now: number): string | null {
  const error = ui.errors[id]

  return error !== undefined && messageEndsAt(error.at, ui.listInput, now) !== null ? error.text : null
}

/** The line under the tabs for a press whose row is gone, while it shows. */
export function noticeOf(ui: UiState, now: number): UiState['notice'] {
  return ui.notice !== null && messageEndsAt(ui.notice.at, ui.listInput, now) !== null ? ui.notice : null
}

/** Whether a state holds what the person would lose with it: a draft with words, or a reply still on its way. */
export const isUiWorthKeeping = (ui: UiState): boolean =>
  Object.values(ui.drafts).some(hasWords) || Object.keys(ui.sentReplies).length > 0

/**
 * The other sessions' states a host keeps at `now`: those holding a draft or a sent reply, the most recently shown
 * first, at most `MAX_KEPT_UI`, and those left so lately that they open on the tab the person left. The session shown
 * is always kept.
 */
export function keptUiStates(
  states: Record<string, { ui: UiState; shownAt: number }>,
  shownId: string | null,
  now: number,
): Record<string, { ui: UiState; shownAt: number }> {
  const others = Object.entries(states)
    .filter(([id, s]) => id !== shownId && isUiWorthKeeping(s.ui))
    .sort(([, a], [, b]) => b.shownAt - a.shownAt)
    .slice(0, MAX_KEPT_UI)
  const justLeft = Object.entries(states).filter(([, s]) => !isTabLetGo(s.ui, now))
  const shown = shownId !== null && states[shownId] ? [[shownId, states[shownId]] as const] : []

  return Object.fromEntries([...shown, ...justLeft, ...others])
}
