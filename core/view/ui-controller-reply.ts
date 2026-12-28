import { drawnLists, latestUndo, tabUndos } from './action-plan'
import { prRowIds } from './arrivals'
import { pressRowId, isPrPress, type PrPress } from './pr-press'
import { prMarkId } from './pr-rows'
import { actionId } from '../domain/press-labels'
import { isPressConfirmed, noteText } from './press-reducer'
import { drawnPreconditions } from './press-preconditions'
import type { RowPress } from '../domain/presses'
import { isHeldHandoff } from './pressed'
import type { LastAction, SentReply } from '../../types'
import { allRows } from './rows'
import type { SessionView } from './session-view'
import { lastActionKey, PRESS_TIMEOUT_MS } from './session-view'
import { isRowTab } from './tabs'
import { draftedRows, hasTypedWords, hasWords, heldReplies, keptDiscards, SETTLED_MS, type Holds } from './timing'
import { selectRestored } from './ui-controller-restored'
import { isGuardedPress, selectedOf, tabWaits, withCursor } from './ui-controller-selection'
import {
  editsSentReply,
  isReplySaved,
  isReplyUnsent,
  isReplyWaiting,
  mayStillBeTaken,
  opensWithoutSentText,
  replyDeliveryId,
} from './ui-controller-sent-reply'
import {
  DEMO_REPLY_MS,
  type InputKind,
  type PressOut,
  type SettledOutcome,
  type UiState,
  type UiStep,
  withCommands,
} from './ui-controller-types'

/** The holds the host passes to `sessionView` and with a press. */
export function holdsOf(ui: UiState, now: number): Holds {
  const undoOut = Object.values(ui.pressesOut).flatMap(p =>
    p.action === 'undo' || p.action === 'pr-undo' ? [p.rowId] : [],
  )
  const undoShown =
    ui.config.undoClock === 'first-read'
      ? Object.entries(ui.undoSeen).flatMap(([id, at]) => (at + SETTLED_MS > now ? [id] : []))
      : undefined

  return {
    replies: heldReplies(ui.typing, ui.drafts),
    drafted: draftedRows(ui.drafts),
    discarded: keptDiscards(ui.discarded, ui.shownSince),
    shownSince: ui.shownSince,
    timesAway: ui.timesAway,
    listInput: ui.listInput,
    ...(undoShown === undefined ? {} : { undoShown }),
    undoOut,
  }
}

const isListed = (view: SessionView, id: string) =>
  allRows(view).some(r => r.id === id) || prRowIds(view.prs.drawn).includes(id)

/** Whether row `id`'s draft is still the reply last sent on it. */
const isSentDraft = (ui: UiState, id: string) =>
  ui.sentReplies[id] !== undefined && ui.drafts[id]?.text.trim() === ui.sentReplies[id].text

/**
 * Opens row `id`'s field with the words the person typed there, else a seed, and holds the row. The cursor then stays, whatever reply is out. A
 * reply its host still holds stays out of the field, so the agent does not get its words twice.
 */
export function openField(ui: UiState, view: SessionView, id: string, seed: string | undefined, now: number): UiStep {
  const sent = ui.sentReplies[id]
  const isWaitingReply =
    sent !== undefined &&
    isSentDraft(ui, id) &&
    opensWithoutSentText(sent, view, id, ui.pressesOut[sent.pressId]?.rowId === id)
  const kept = isWaitingReply ? undefined : ui.drafts[id]
  const isSeeded = seed !== undefined && !(kept && hasTypedWords(kept))
  const draft = isSeeded ? { text: seed, since: now, seed } : (kept ?? { text: '', since: now })
  const sentReplies = isWaitingReply ? { ...ui.sentReplies, [id]: { ...sent, isDraftCleared: true } } : ui.sentReplies
  let next: UiState = { ...ui, typing: id, drafts: { ...ui.drafts, [id]: draft }, sentReplies, repliedOn: null }
  const tab = ui.tab
  if (isRowTab(tab) && ui.selection[tab].id === null && selectedOf(ui, view, tab) === id)
    next = withCursor(next, tab, { id, index: tabWaits(ui, view, tab).findIndex(r => r.id === id), guard: null })

  return withCommands(next, { kind: 'focus-field', id })
}

export function editDraft(ui: UiState, id: string, text: string, now: number): UiState {
  const previous = ui.drafts[id]
  const drafts = { ...ui.drafts, [id]: { ...previous, text, since: previous?.since ?? now } }
  if (!editsSentReply(ui.sentReplies[id], previous?.text, text)) return { ...ui, drafts }
  const { [id]: _sent, ...sentReplies } = ui.sentReplies
  return { ...ui, drafts, sentReplies }
}

export function closeField(ui: UiState, view: SessionView, id: string, isDiscard: boolean, now: number): UiStep {
  const typing = ui.typing === id ? null : ui.typing
  if (!isDiscard) return withCommands(releasedDrafts({ ...ui, typing }, view, now))
  const { [id]: _draft, ...drafts } = ui.drafts
  const { [id]: _sent, ...others } = ui.sentReplies
  const sentReplies = isSentDraft(ui, id) ? others : ui.sentReplies
  const next = releasedDrafts({ ...ui, typing, drafts, sentReplies }, view, now)
  const isReplyBack = next.drafts[id] !== undefined

  return withCommands(
    isReplyBack ? next : { ...next, discarded: { ...keptDiscards(ui.discarded, ui.shownSince), [id]: now } },
  )
}

/** The words of row `id`'s typed reply while it is held, which its Cancel puts back in the field. */
function heldReplyOf(view: SessionView, id: string): { reply?: string } {
  const last = view.lastActions[id]

  return last?.reply !== undefined && isHeldHandoff(last) ? { reply: last.reply } : {}
}

/**
 * `ui` once the Undo on row `id` ended. A confirmed one took back the row's sent reply, so its words stay as a draft.
 * A refused one closes the field it opened at the press, unless the person changed the words since.
 */
function undoEnded(ui: UiState, id: string, isConfirmed: boolean, now: number): UiState {
  const isRestoring = ui.restoring?.id === id
  if (isConfirmed) {
    const { [id]: _sent, ...sentReplies } = ui.sentReplies
    return { ...ui, sentReplies, restoring: ui.restoring && isRestoring ? { ...ui.restoring, at: now } : ui.restoring }
  }
  const typing = ui.typing === id && isSentDraft(ui, id) ? null : ui.typing

  return { ...ui, typing, restoring: isRestoring ? null : ui.restoring }
}

const isUndoPress = (p: RowPress | PrPress) => p.action === 'undo' || p.action === 'pr-undo'

/** The presses that answer a row, ask the agent about it or close it, which would speak over a reply still out on it. */
const SPEAKS_FOR_ROW: ReadonlySet<string> = new Set<RowPress['action']>([
  'answer',
  'explain',
  'compare',
  'done',
  'dismiss',
  'address',
  'issue',
  'discuss',
  'step',
])

/** Whether row `id`'s latest reply is still out and the person has not pressed Cancel on it. */
function isSendingReply(ui: UiState, id: string): boolean {
  const sentId = ui.sentReplies[id]?.pressId
  if (sentId === undefined) return false
  const isCancelled = Object.values(ui.pressesOut).some(
    o => o.rowId === id && o.action === 'undo' && o.pressId > sentId,
  )
  return ui.pressesOut[sentId] !== undefined && !isCancelled
}

/**
 * Sends a press, unless it repeats an action still out on its row, falls in the guard of the input that opened the
 * row, speaks for a row whose own reply is still out, or is a reply with no words. A reply repeats only when a reply
 * is out on its row and its words match the row's latest sent reply. A reply's field closes and its draft stays,
 * holding its row, until the reply arrives. The press carries what `drawnPreconditions` reads from `view`, so `view`
 * must be the one the person pressed in.
 */
export function press(ui: UiState, view: SessionView, p: RowPress | PrPress, by: InputKind, now: number): UiStep {
  const rowId = pressRowId(p)
  const action = actionId(p)
  const isReply = p.action === 'type'
  const isOtherReply = isReply && ui.sentReplies[rowId]?.text !== p.text.trim()
  const isRepeat = !isOtherReply && Object.values(ui.pressesOut).some(o => o.rowId === rowId && o.action === action)
  const isBlank = isReply && p.text.trim() === ''
  const isOverReply = SPEAKS_FOR_ROW.has(p.action) && !ui.config.canLoseSends && isSendingReply(ui, rowId)
  if (isRepeat || isBlank || isOverReply || isGuardedPress(ui, ui.tab, rowId, by, now)) return withCommands(ui)
  const holds = holdsOf(ui, now)
  const pressId = ui.nextPressId
  const atBefore = view.lastActions[rowId]?.at ?? null
  const lastBefore = lastActionKey(view, rowId)
  const out: PressOut = { pressId, rowId, tab: ui.tab, action, isReply, at: now, atBefore, lastBefore, by }
  const { [rowId]: _error, ...errors } = ui.errors
  const { [rowId]: _note, ...notes } = ui.notes
  let next: UiState = {
    ...ui,
    nextPressId: pressId + 1,
    pressesOut: { ...ui.pressesOut, [pressId]: out },
    errors,
    notes,
    ...(p.action === 'undo' ? { restoring: { id: rowId, at: now, by, ...heldReplyOf(view, rowId) } } : {}),
  }
  if (isReply) {
    const text = p.text.trim()
    const sent = { pressId, text, atBefore, isConfirmed: false }
    next = {
      ...next,
      typing: next.typing === rowId ? null : next.typing,
      handOffOpened: next.handOffOpened?.id === rowId ? null : next.handOffOpened,
      drafts: { ...next.drafts, [rowId]: { text: p.text, since: next.drafts[rowId]?.since ?? now } },
      sentReplies: { ...next.sentReplies, [rowId]: sent },
    }
  }
  const tab = ui.tab
  const isPinning = !isUndoPress(p) && !isPrPress(p)
  if (isPinning && isRowTab(tab) && ui.selection[tab].id === null) {
    const index = tabWaits(ui, view, tab).findIndex(r => r.id === rowId)
    if (index >= 0) next = withCursor(next, tab, { id: rowId, index, guard: null })
  }
  const isReplyAtCursor = isReply && isRowTab(tab) && selectedOf(next, view, tab) === rowId
  next = { ...next, repliedOn: isReplyAtCursor ? { tab, id: rowId, pressId, by } : null }

  return withCommands(next, { kind: 'press', pressId, press: p, holds, when: drawnPreconditions(view, p) })
}

/** When row or PR `id` closed, by the session's clock, or null when the view draws it unsettled or not at all. */
function settledAt(view: SessionView, id: string): number | null {
  const row = allRows(view).find(r => r.id === id)?.state
  const pr = view.prs.drawn.find(d => prMarkId(d.pr.ref) === id)?.state
  const state = row ?? pr

  return state?.is === 'settled' ? state.at : null
}

/** Whether settled row `id` still offers its Undo, by the look's Undo clock. */
function isUndoShown(ui: UiState, view: SessionView, id: string, now: number): boolean {
  const at = ui.config.undoClock === 'first-read' ? (ui.undoSeen[id] ?? null) : settledAt(view, id)

  return at !== null && now < at + SETTLED_MS
}

/** The undo key: the shown tab's Undo whose row closed last. */
export function undoKey(ui: UiState, view: SessionView, now: number): UiStep {
  if (!isRowTab(ui.tab)) return withCommands(ui)
  const lists = drawnLists(
    view,
    () => true,
    r => r,
  )
  const isStillShown = (id: string) => ui.config.undoClock === 'session' || isUndoShown(ui, view, id, now)
  const undos = tabUndos(ui.tab, lists, view.prs.drawn).filter(u => isStillShown(pressRowId(u.press)))
  const latest = latestUndo(undos)

  return latest === null ? withCommands(ui) : press(ui, view, latest.press, 'key', now)
}

/**
 * Whether the person has not moved since `out`: the same tab shows, no field is open, and no input or press of theirs
 * came after it, even within the same millisecond. A cursor the controller moved meanwhile, as when the host saved the
 * reply's row as answered, does not count.
 */
function hasNotMoved(ui: UiState, out: PressOut): boolean {
  const isQuiet = ui.listInput === null || ui.listInput.last <= out.at
  const isLastPress = ui.nextPressId === out.pressId + 1

  return ui.tab === out.tab && ui.typing === null && isQuiet && isLastPress
}

const isNotSentShown = (view: SessionView, id: string) =>
  allRows(view).find(r => r.id === id)?.feedback?.is === 'notSent'

/**
 * What a press's answer does: notes, errors, a reopened field, Undo's restored row, the demo's reply. A Resume press's
 * answer only reports an error the session did not save, since the page draws a saved one from the last action.
 */
export function pressSettled(
  ui: UiState,
  view: SessionView,
  pressId: number,
  outcome: SettledOutcome,
  now: number,
): UiStep {
  const out = ui.pressesOut[pressId]
  if (out === undefined) return withCommands(ui)
  const { [pressId]: _out, ...pressesOut } = ui.pressesOut
  let next: UiState = { ...ui, pressesOut }
  const isFailureShown = (view.steps.stop?.failure ?? null) !== null
  if (out.action === 'resume' && (outcome.error === null || isFailureShown)) return withCommands(next)
  const row = out.rowId
  const isUndo = out.action === 'undo' || out.action === 'pr-undo'
  const hasUndoTimeEnded = isUndo && !isUndoShown(ui, view, row, now)
  const isRowListed = isListed(view, row) && !hasUndoTimeEnded
  if (outcome.note === 'stale')
    next = isRowListed
      ? { ...next, notes: { ...next.notes, [row]: { note: 'stale', at: now } } }
      : { ...next, notice: { text: noteText(), at: now, isError: false } }
  const errorShown = outcome.isMadeAgain || isNotSentShown(view, row) ? null : outcome.error
  if (errorShown !== null)
    next = isRowListed
      ? { ...next, errors: { ...next.errors, [row]: { text: errorShown, at: now } } }
      : { ...next, notice: { text: errorShown, at: now, isError: true } }
  const isConfirmed = isPressConfirmed(outcome)
  if (!isConfirmed && next.repliedOn?.pressId === pressId) next = { ...next, repliedOn: null }
  const sent = next.sentReplies[row]
  if (sent?.pressId === pressId) {
    const isRefused = outcome.error !== null || outcome.note !== null
    next = isRefused
      ? replyKept(next, view, row, true, now)
      : { ...next, sentReplies: { ...next.sentReplies, [row]: { ...sent, isConfirmed } } }
  }
  if (out.action === 'undo') next = undoEnded(next, row, isConfirmed, now)
  const restored = selectRestored(next, view, now)
  next = restored.ui
  if (outcome.isDemoSent)
    next = { ...next, demoReplies: [...next.demoReplies, { pressId, dueAt: now + DEMO_REPLY_MS }] }
  const isReplyRefused = out.isReply && (outcome.error !== null || outcome.note === 'stale')
  const isReplyBack = isReplyRefused && !outcome.isMadeAgain
  if (!(isReplyBack || outcome.isRowFailed) || !hasNotMoved(next, out)) return withCommands(next, ...restored.commands)
  const index = isRowTab(out.tab) ? tabWaits(next, view, out.tab).findIndex(r => r.id === row) : -1
  const back = isRowTab(out.tab) ? withCursor(next, out.tab, { id: row, index, guard: null }) : next

  return isReplyBack
    ? withCommands({ ...back, typing: row }, ...restored.commands, { kind: 'focus-field', id: row })
    : withCommands(back, ...restored.commands)
}

/** Whether press `out` still waits on its row's message, which a host holds or queues until the agent takes it. */
function isWaitingOnDelivery(view: SessionView, out: PressOut): boolean {
  const state = view.lastActions[out.rowId]?.delivery?.state

  return state === 'held' || state === 'queued'
}

/** When each press out that has no message under way gives up. */
export function pressEndsAt(ui: UiState, view: SessionView): number[] {
  return Object.values(ui.pressesOut).flatMap(o => (isWaitingOnDelivery(view, o) ? [] : [o.at + PRESS_TIMEOUT_MS]))
}

/** Presses that got no answer by `PRESS_TIMEOUT_MS`, with no message under way, end as not confirmed. */
export function expirePresses(ui: UiState, view: SessionView, now: number): UiState {
  const isEnded = (o: PressOut) => now >= o.at + PRESS_TIMEOUT_MS && !isWaitingOnDelivery(view, o)
  const ended = Object.values(ui.pressesOut).filter(isEnded)
  if (ended.length === 0) return ui
  const pressesOut = Object.fromEntries(Object.entries(ui.pressesOut).filter(([, o]) => !isEnded(o)))
  const isReplyEnded = ended.some(o => o.pressId === ui.repliedOn?.pressId)

  return { ...ui, pressesOut, repliedOn: isReplyEnded ? null : ui.repliedOn }
}

/** `keep` is final, and `unconfirmed` keeps the words too, but the reply may still arrive. */
type SentFate = 'wait' | 'release' | 'keep' | 'unconfirmed'

/** What the view says about a sent reply: still on its way, arrived, refused, or not confirmed yet. */
function sentFate(ui: UiState, view: SessionView, row: string, now: number): SentFate {
  const sent = ui.sentReplies[row]
  if (sent === undefined) return 'keep'
  const isOut = ui.pressesOut[sent.pressId]?.rowId === row || mayStillBeTaken(sent, now)

  return replyFate(sent, view.lastActions[row], isOut)
}

/** What `last`, the row's last action as its host published it, says about `sent`, while its press `isOut` or not. */
export function replyFate(sent: SentReply, last: LastAction | undefined, isOut: boolean): SentFate {
  if (last === undefined) return sent.atBefore === null && isOut ? 'wait' : sent.isConfirmed ? 'release' : 'keep'
  if (sent.deliveryId && last.priorReply?.id === sent.deliveryId)
    return last.priorReply.arrived ? 'release' : 'unconfirmed'
  if (!isReplySaved(sent, last)) return isOut ? 'wait' : 'keep'
  if (isReplyWaiting(sent, last)) return 'wait'
  const state = last.delivery?.state
  if (state === 'unconfirmed') return state

  return state === 'failed' ? 'keep' : 'release'
}

/**
 * `ui` once row `row`'s sent reply did not arrive, for good when `isOver`. Words that left the draft come back, unless
 * the person typed others since. An open field takes nothing until it closes. The draft dates from when the host saved
 * the reply, so it holds the row through a close that came after.
 */
function replyKept(ui: UiState, view: SessionView, row: string, isOver: boolean, now: number): UiState {
  const sent = ui.sentReplies[row]
  const isUnchanged = !isOver && !sent?.isDraftCleared
  if (sent === undefined || ui.typing === row || isUnchanged) return ui
  const { [row]: _sent, ...others } = ui.sentReplies
  const draft = ui.drafts[row]
  const last = view.lastActions[row]
  const savedAt = isReplySaved(sent, last) ? last?.at : undefined
  const isReplaced = draft !== undefined && hasWords(draft)
  if (!sent.isDraftCleared || !isReplyUnsent(sent, last) || isReplaced)
    return isOver ? { ...ui, sentReplies: others } : ui

  const sentReplies = isOver ? others : { ...others, [row]: { ...sent, isDraftCleared: false } }
  return { ...ui, sentReplies, drafts: { ...ui.drafts, [row]: { text: sent.text, since: savedAt ?? now } } }
}

/**
 * Deletes each sent reply's draft, unedited and with its field closed, once the view shows it queued or arrived. A
 * queued one keeps its record, which brings its words back if it fails. An unconfirmed one keeps both, since a host
 * without `isDeliveryHeldUntilRun` saves each send as unconfirmed until the agent takes it. A reply whose Cancel is out
 * keeps its draft, since the view can show the press gone before the Cancel's answer comes.
 */
export function releasedDrafts(ui: UiState, view: SessionView, now: number): UiState {
  let next = ui
  for (const row of Object.keys(ui.sentReplies)) {
    const isTakingBack = Object.values(ui.pressesOut).some(o => o.rowId === row && o.action === 'undo')
    if (isTakingBack || ui.restoring?.id === row) continue
    const prior = next.sentReplies[row]
    if (!prior) continue
    const deliveryId = replyDeliveryId(prior, view.lastActions[row])
    if (deliveryId && deliveryId !== prior.deliveryId)
      next = { ...next, sentReplies: { ...next.sentReplies, [row]: { ...prior, deliveryId } } }
    const fate = sentFate(next, view, row, now)
    if (fate === 'keep' || fate === 'unconfirmed') next = replyKept(next, view, row, fate === 'keep', now)
    const sent = next.sentReplies[row]
    const last = view.lastActions[row]
    const isQueued = sent !== undefined && isReplySaved(sent, last) && last?.delivery?.state === 'queued'
    if (!(fate === 'release' || isQueued) || next.typing === row) continue
    const isCleared = !sent?.isDraftCleared && isSentDraft(next, row)
    if (isQueued && !isCleared) continue
    const { [row]: _sent, ...others } = next.sentReplies
    const { [row]: _draft, ...without } = next.drafts
    const queued = isQueued && isCleared ? { ...others, [row]: { ...sent, isDraftCleared: true } } : next.sentReplies
    next = { ...next, drafts: isCleared ? without : next.drafts, sentReplies: isQueued ? queued : others }
  }

  return next
}
