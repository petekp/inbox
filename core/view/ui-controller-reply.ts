import { drawnLists } from './action-plan'
import { latestUndo, tabUndos } from './shown-undos'
import { notSentOf } from './feedback'
import { prRowIds } from './arrivals'
import { pressRowId, type PrPress } from './pr-press'
import { prMarkId } from './pr-rows'
import { actionId } from '../domain/press-labels'
import { isPressConfirmed, noteText } from './press-reducer'
import { drawnPreconditions } from './press-preconditions'
import type { RowPress } from '../domain/presses'
import { answersLabel, givenAnswers } from '../domain/point-answers'
import { withDraft, withoutPart, isSamePart } from './draft-parts'
import type { SentPart } from './draft-parts'
import { isCancelOffered } from './held-cancel'
import { isHeldHandoff, isHeldSend } from './pressed'
import type { Draft, LastAction } from '../../types'
import { allRows, type SettledState } from './rows'
import type { SessionView } from './session-view'
import { lastActionKey, PRESS_TIMEOUT_MS } from './session-view'
import { isRowTab } from './tabs'
import {
  draftedRows,
  hasTypedWords,
  hasWords,
  heldReplies,
  keptDiscards,
  PRESS_GUARD_MS,
  SETTLED_MS,
  writingOn,
} from './timing'
import type { Holds } from './timing'
import { withEditedSuggestion } from './suggested-goals'
import { selectRestored } from './ui-controller-restored'
import { GOAL_KEYS_ID } from './status-keys'
import { isGuardedPress, selectedOf, tabWaits, withCursor, withCursorKeptOn } from './ui-controller-selection'
import {
  draftSending,
  isSentDraft,
  releasedDrafts,
  replyKept,
  takesBackReply,
  withWaitingReplyOut,
} from './ui-controller-sent-drafts'
import { askedIn, editsSentReply, itemAsSent } from './ui-controller-sent-reply'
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
    replies: heldReplies(ui),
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

/**
 * Opens row `id`'s field with the words the person typed there, else a seed, and holds the row. The cursor then stays, whatever reply is out. A
 * reply its host still holds stays out of the field, so the agent does not get its words twice.
 */
export function openField(ui: UiState, view: SessionView, id: string, seed: string | undefined, now: number): UiStep {
  const { draft: kept, sentReplies } = withWaitingReplyOut(ui, view, id, 'field')
  const isSeeded = seed !== undefined && !(kept && hasTypedWords(kept))
  const tookBack = kept?.tookBack ? { tookBack: kept.tookBack } : {}
  const words = kept ?? { text: '', since: now }
  const keptWords = seed === undefined ? words : { ...words, seed }
  const draft = isSeeded ? { text: seed, since: now, seed, ...tookBack } : keptWords
  const drafts = { ...ui.drafts, [id]: draft }
  const next: UiState = { ...ui, typing: id, pointsPage: null, drafts, sentReplies, repliedOn: null }

  const isAtCursor = selectedOf(ui, view, ui.tab) === id

  return withCommands(isAtCursor ? withCursorKeptOn(next, ui, view, id) : next, { kind: 'focus-field', id })
}

export function editDraft(ui: UiState, id: string, text: string, now: number): UiState {
  const previous = ui.drafts[id]

  return withDraftEdited(ui, id, { ...previous, text, since: previous?.since ?? now })
}

/** `ui` with row `id`'s draft as the person changed it. */
export function withDraftEdited(ui: UiState, id: string, draft: Draft): UiState {
  const drafts = { ...ui.drafts, [id]: draft }
  if (!editsSentReply(ui.sentReplies[id], ui.drafts[id], draft)) return { ...ui, drafts }
  const { [id]: _sent, ...sentReplies } = ui.sentReplies

  return { ...ui, drafts, sentReplies }
}

export function closeField(ui: UiState, view: SessionView, id: string, isDiscard: boolean, now: number): UiStep {
  const typing = ui.typing === id ? null : ui.typing
  if (!isDiscard) return withCommands(releasedDrafts({ ...ui, typing }, view, now))
  const drafts = withDraft(ui.drafts, id, withoutPart(ui.drafts[id], {}))
  const { [id]: _sent, ...others } = ui.sentReplies
  const sentReplies = isSentDraft(ui, id) ? others : ui.sentReplies
  const next = releasedDrafts({ ...ui, typing, drafts, sentReplies }, view, now)
  const back = next.drafts[id]
  const isReplyBack = back !== undefined && hasWords(back)

  return withCommands(
    isReplyBack ? next : { ...next, discarded: { ...keptDiscards(ui.discarded, ui.shownSince), [id]: now } },
  )
}

/** What row `id`'s reply carried while it is held, which its Cancel puts back. */
function heldReplyOf(view: SessionView, id: string): Pick<LastAction, 'reply' | 'points'> & { heldAt?: number } {
  const last = view.lastActions[id]
  if (last?.points && isHeldSend(last)) return { points: last.points, heldAt: last.at }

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
  const isAsSent = isSentDraft(ui, id)
  const typing = ui.typing === id && isAsSent ? null : ui.typing
  const pointsPage = ui.pointsPage?.id === id && isAsSent ? null : ui.pointsPage

  return { ...ui, typing, pointsPage, restoring: isRestoring ? null : ui.restoring }
}

/** `pressesOut` as another press on the goal goes out. Each press on the goal changes it at once, so the ones before are over. */
const followed = (pressesOut: UiState['pressesOut']): UiState['pressesOut'] =>
  Object.fromEntries(
    Object.entries(pressesOut).map(([id, o]) => [id, o.rowId === GOAL_KEYS_ID ? { ...o, isFollowed: true } : o]),
  )

const isUndoPress = (p: RowPress | PrPress) => p.action === 'undo' || p.action === 'pr-undo'

/** What press `p` sends as a reply, or null when it is none. */
function replyPartOf(p: RowPress | PrPress, view: SessionView): SentPart | null {
  if (p.action === 'type') return { text: p.text.trim() }
  if (p.action !== 'answer-points') return null
  const points = givenAnswers(p.answers)
  const asked = itemAsSent(view, p.id)?.points

  return { text: answersLabel(asked ?? [], points), points }
}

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

/** Whether `p` is the second click of a double-click on a PR's button on the Status page, where Cancel takes its place. */
function isSecondClickOnPrLine(ui: UiState, view: SessionView, p: RowPress | PrPress, by: InputKind, now: number) {
  const last = p.action === 'undo' ? view.lastActions[p.id] : undefined
  const isOnStatus = by === 'click' && !isRowTab(ui.tab)

  return isOnStatus && last?.kind === 'handoff' && now < last.at + PRESS_GUARD_MS
}

/**
 * Sends a press, unless it repeats an action still out on its row, falls in the guard of the input that opened the
 * row, speaks for a row whose own reply is still out, or is a reply with no words. A press on the goal repeats only the
 * goal's latest. A reply repeats only when a reply is out on its row and its words match the row's latest sent reply. A
 * reply's field closes and its draft stays, holding its row, until the reply arrives. The press carries what
 * `drawnPreconditions` reads from `view`, so `view` must be the one the person pressed in.
 */
export function press(ui: UiState, view: SessionView, p: RowPress | PrPress, by: InputKind, now: number): UiStep {
  const rowId = pressRowId(p)
  const action = actionId(p)
  const reply = replyPartOf(p, view)
  const isReply = reply !== null
  const lastSent = ui.sentReplies[rowId]
  const isOtherReply = isReply && !(lastSent && isSamePart(lastSent, reply))
  const isSameOut = (o: PressOut) => o.rowId === rowId && o.action === action && !o.isFollowed
  const isRepeat = !isOtherReply && Object.values(ui.pressesOut).some(isSameOut)
  const isBlank = reply !== null && (reply.points ? Object.keys(reply.points).length === 0 : reply.text === '')
  const isOverReply = SPEAKS_FOR_ROW.has(p.action) && !ui.config.canLoseSends && isSendingReply(ui, rowId)
  const isGuarded = isGuardedPress(ui, ui.tab, rowId, by, now) || isSecondClickOnPrLine(ui, view, p, by, now)
  if (isRepeat || isBlank || isOverReply || isGuarded) return withCommands(ui)
  const holds = holdsOf(ui, now)
  const pressId = ui.nextPressId
  const atBefore = view.lastActions[rowId]?.at ?? null
  const lastBefore = lastActionKey(view, rowId)
  const asked = askedIn(view, rowId)
  const out: PressOut = {
    pressId,
    rowId,
    tab: ui.tab,
    action,
    isReply,
    at: now,
    atBefore,
    lastBefore,
    by,
    ...(asked ? { asked } : {}),
  }
  const { [rowId]: _error, ...errors } = ui.errors
  const { [rowId]: _note, ...notes } = ui.notes
  let next: UiState = {
    ...ui,
    nextPressId: pressId + 1,
    pressesOut: { ...(rowId === GOAL_KEYS_ID ? followed(ui.pressesOut) : ui.pressesOut), [pressId]: out },
    errors,
    notes,
    ...(takesBackReply(p.action, rowId) ? { restoring: { id: rowId, at: now, by, ...heldReplyOf(view, rowId) } } : {}),
  }
  if (reply !== null) {
    next = {
      ...next,
      typing: next.typing === rowId ? null : next.typing,
      pointsPage: next.pointsPage?.id === rowId ? null : next.pointsPage,
      handOffOpened: next.handOffOpened?.id === rowId ? null : next.handOffOpened,
      drafts: { ...next.drafts, [rowId]: draftSending(next, view, rowId, p.action === 'type' ? p : reply, now) },
      sentReplies: { ...next.sentReplies, [rowId]: { pressId, ...reply, atBefore, isConfirmed: false } },
    }
  }
  const tab = ui.tab
  if (!isUndoPress(p)) next = withCursorKeptOn(next, ui, view, rowId)
  const isReplyAtCursor = isReply && isRowTab(tab) && selectedOf(next, view, tab) === rowId
  next = { ...next, repliedOn: isReplyAtCursor ? { tab, id: rowId, pressId, by } : null }

  return withCommands(next, {
    kind: 'press',
    pressId,
    press: withEditedSuggestion(p, ui, view.statusPage),
    holds,
    when: drawnPreconditions(view, p),
  })
}

/** Row or PR `id` as it closed, or null when the view draws it unsettled or not at all. */
function settledOf(view: SessionView, id: string): SettledState | null {
  const row = allRows(view).find(r => r.id === id)?.state
  const pr = view.prs.drawn.find(d => prMarkId(d.pr.ref) === id)?.state
  const state = row ?? pr

  return state?.is === 'settled' ? state : null
}

/**
 * Whether settled row `id` still offers its Undo, by the look's Undo clock. An answer that waits for the person's next
 * message offers Cancel until they write.
 */
function isUndoShown(ui: UiState, view: SessionView, id: string, now: number): boolean {
  const settled = settledOf(view, id)
  const last = view.lastActions[id]
  if (settled?.delivery === 'waiting' || (last && isCancelOffered(last, now))) return true
  const at = ui.config.undoClock === 'first-read' ? (ui.undoSeen[id] ?? null) : (settled?.at ?? null)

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
  const undos = tabUndos(ui.tab, lists, view.prs.drawn, view.lastActions, now).filter(u =>
    isStillShown(pressRowId(u.press)),
  )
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

  return ui.tab === out.tab && writingOn(ui) === null && isQuiet && isLastPress
}

const isNotSentShown = (view: SessionView, id: string) =>
  notSentOf(allRows(view).find(r => r.id === id)?.feedback ?? null) !== null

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
      ? {
          ...next,
          errors: { ...next.errors, [row]: { text: errorShown, at: now, ...(out.asked ? { asked: out.asked } : {}) } },
        }
      : { ...next, notice: { text: errorShown, at: now, isError: true } }
  const isConfirmed = isPressConfirmed(outcome)
  if (!isConfirmed && next.repliedOn?.pressId === pressId) next = { ...next, repliedOn: null }
  const sent = next.sentReplies[row]
  if (sent?.pressId === pressId) {
    const isRefused = outcome.error !== null || outcome.note !== null
    const mayHaveArrived = outcome.isUnconfirmed === true && sent.points !== undefined
    next = isRefused
      ? replyKept(next, view, row, !mayHaveArrived, now)
      : { ...next, sentReplies: { ...next.sentReplies, [row]: { ...sent, isConfirmed } } }
  }
  if (takesBackReply(out.action, row)) next = undoEnded(next, row, isConfirmed, now)
  const restored = selectRestored(next, view, now)
  next = restored.ui
  if (outcome.isDemoSent)
    next = { ...next, demoReplies: [...next.demoReplies, { pressId, dueAt: now + DEMO_REPLY_MS }] }
  const isReplyRefused = out.isReply && (outcome.error !== null || outcome.note === 'stale')
  const isReplyBack = isReplyRefused && !outcome.isMadeAgain
  const isUnmoved = hasNotMoved(next, out)
  const isFieldBack = isReplyBack && !sent?.points && isUnmoved
  const waits = isRowTab(out.tab) ? tabWaits(next, view, out.tab) : []
  const index = waits.findIndex(r => r.id === row)
  const isOnlyRowBack =
    errorShown !== null && waits[index]?.isWaiting === true && selectedOf(next, view, out.tab) === null
  const isBack = ((isReplyBack || outcome.isRowFailed) && isUnmoved) || isOnlyRowBack
  if (!isBack) return withCommands(next, ...restored.commands)
  const back = isRowTab(out.tab) ? withCursor(next, out.tab, { id: row, index, guard: null }) : next

  return isFieldBack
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
