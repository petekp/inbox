import { isChoiceId } from '../domain/choices'
import { pressesOf } from '../domain/kept-presses'
import { tintStepsAfter, titleTintEndsAt } from './arrivals'
import { choiceListedAt } from './choice-lines'
import { cancelEndsAt } from './choice-reply'
import { prMarkId } from './pr-rows'
import { reviewWaitChangeAt } from './review-wait'
import { allRows, type SettledState } from './rows'
import { PRESS_TIMEOUT_MS, showsRunningMark, type SessionView } from './session-view'
import { isRowTab } from './tabs'
import { messageEndsAt, messageWakeAt } from './message-ends'
import {
  earliestOf,
  FOLD_QUIET_MS,
  isSeenAt,
  nextFoldAt,
  PRESS_GUARD_MS,
  QUEUED_AFTER_MS,
  queuedSentAt,
  RUNNING_FRAME_MS,
  SETTLED_MS,
  timedChangeAt,
} from './timing'
import { pressEndsAt } from './ui-controller-reply'
import { hasHeldArrivals, newRowsOf } from './ui-controller-tabs'
import { COLLAPSE_WAIT_MS, type UiCommand, type UiState, type UiStep, withCommands } from './ui-controller-types'

/** Each settled row and PR the view still draws, by the id its Undo clock is kept under. */
function settledStates(view: SessionView): { id: string; state: SettledState }[] {
  const rows = allRows(view).flatMap(r => (r.state.is === 'settled' ? [{ id: r.id, state: r.state }] : []))
  const prs = view.prs.drawn.flatMap(d =>
    d.state.is === 'settled' ? [{ id: prMarkId(d.pr.ref), state: d.state }] : [],
  )

  return [...rows, ...prs]
}

/**
 * For the first-read Undo clock: when the look first read each settled row or PR it still draws, or when a row settled
 * that did so before the look showed its tab or out of the person's sight, since Cancel's time began at its press.
 */
export function seenSettled(ui: UiState, view: SessionView, now: number): Record<string, number> {
  if (ui.config.undoClock !== 'first-read') return {}

  const firstSeenAt = ({ at }: SettledState) => (isSeenAt(at, ui) ? now : at)

  return Object.fromEntries(settledStates(view).map(({ id, state }) => [id, ui.undoSeen[id] ?? firstSeenAt(state)]))
}

const nextBoundary = (now: number, step: number) => (Math.floor(now / step) + 1) * step

/** The next step of a title tint drawn in steps, or its end for a look that draws it once. */
function tintWakeAt(ui: UiState, view: SessionView, now: number): number | null {
  if (ui.config.titleTint === 'self') return null
  const seen = new Map(Object.entries(ui.closedSeen))
  const endsAt = titleTintEndsAt(newRowsOf(ui), view, seen, now)
  if (ui.config.titleTint === 'end' || endsAt === null) return endsAt
  const starts = [...Object.values(ui.newRows).flatMap(r => (r.shownAt === null ? [] : [r.shownAt])), ...seen.values()]

  return earliestOf([...starts.flatMap(at => tintStepsAfter(at, now)), endsAt])
}

/** When the next running-mark frame is due, for a look that draws the marks as text frames. */
function frameWakeAt(ui: UiState, view: SessionView, now: number): number | null {
  if (ui.config.runningMarks !== 'frames' || ui.shownSince === null) return null
  const isRunning = showsRunningMark(view, ui.tab, ui.isHelpShown, now)

  return isRunning ? nextBoundary(now, RUNNING_FRAME_MS) : null
}

/**
 * When the Status page's note or its line of choices next changes on the clock: as the note ends, a choice leaves or the
 * space of Cancel under a choice closes, or as the person's use of the page stops, which keeps what has ended there and
 * a new choice out.
 */
function noteChangesAt(ui: UiState, view: SessionView, now: number): number | null {
  const endsAt = [view.steps?.note?.endsAt ?? null, view.steps?.decided?.endsAt ?? null]
  const { listInput } = ui
  const stopsAt = listInput === null || listInput.isOnNote ? null : listInput.last + FOLD_QUIET_MS
  const isStatusShown = ui.tab === 'overview' && ui.shownSince !== null
  const cancelsEnd = Object.entries(view.lastActions).flatMap(([id, l]) => (isChoiceId(id) ? [cancelEndsAt(l)] : []))

  return earliestOf([...endsAt, ...cancelsEnd, isStatusShown ? stopsAt : null].filter(at => at !== null && at > now))
}

/**
 * When the view changes on the clock alone, or the controller has work due, after `now`: every wake but a running-mark
 * frame or a title tint step, which a look draws from the clock with the view it has. A host that reads the view from
 * a file reads it again only at this time.
 */
export function readWakeAt(ui: UiState, view: SessionView, now: number): number | null {
  const lasts = Object.values(view.lastActions).flatMap(pressesOf)
  const settled = settledStates(view)
  const isFirstRead = ui.config.undoClock === 'first-read'
  const cursor = isRowTab(ui.tab) ? ui.selection[ui.tab] : null
  const isHolding = hasHeldArrivals(ui) || Object.keys(ui.heldClose).length > 0
  const folding = settled.map(({ id, state }) => (isFirstRead ? { ...state, at: ui.undoSeen[id] ?? now } : state))
  const messageWake = ({ at }: { at: number }) => messageWakeAt(at, ui.listInput, now)
  const times: (number | null)[] = [
    ...lasts.flatMap(l => (l.delivery?.state === 'queued' ? [queuedSentAt(l) + QUEUED_AFTER_MS] : [])),
    ...lasts.flatMap(l =>
      l.result === undefined
        ? []
        : [l.result.state === 'pending' ? l.result.at + PRESS_TIMEOUT_MS : messageWake(l.result)],
    ),
    ...lasts.flatMap(l => (l.delivery?.state === 'held' && !l.delivery.waitsForMessage ? [l.delivery.until] : [])),
    ...pressEndsAt(ui, view),
    ...settled.flatMap(({ id, state }) =>
      state.canUndo ? [isFirstRead ? (ui.undoSeen[id] ?? now) + SETTLED_MS : state.at + SETTLED_MS] : [],
    ),
    nextFoldAt(folding, {
      lastTypedMessageAt: ui.host.lastTypedMessageAt,
      listInput: ui.listInput,
      now,
      settleWindowMs: SETTLED_MS,
    }),
    timedChangeAt(view.lastActions, now),
    noteChangesAt(ui, view, now),
    choiceListedAt(ui),
    ...view.prs.drawn.map(({ pr }) => reviewWaitChangeAt(pr, view.lastActions[prMarkId(pr.ref)], now)),
    isHolding && ui.listInput !== null ? ui.listInput.last + FOLD_QUIET_MS : null,
    cursor?.guard ? cursor.guard.at + PRESS_GUARD_MS : null,
    ...[...Object.values(ui.notes), ...Object.values(ui.errors)].map(messageWake),
    ui.notice === null ? null : messageWake(ui.notice),
    ui.restoring === null ? null : ui.restoring.at + SETTLED_MS,
    ...Object.values(ui.collapses).map(c => c.at + COLLAPSE_WAIT_MS),
    ...ui.demoReplies.map(d => d.dueAt),
  ]

  return earliestOf(times.filter(t => t !== null && t > now))
}

/** When something drawn changes on the clock alone, or the controller has work due, after `now`. Null when nothing is. */
export function nextWakeAt(ui: UiState, view: SessionView, now: number): number | null {
  const times = [
    readWakeAt(ui, view, now),
    frameWakeAt(ui, view, now),
    ui.shownSince === null ? null : tintWakeAt(ui, view, now),
  ]

  return earliestOf(times.filter(t => t !== null && t > now))
}

/** Drops what has run its time: notes, errors, the notice, Undo's wait for its row, and collapses never shown. */
export function expired(ui: UiState, view: SessionView, now: number): UiState {
  const collapses = Object.fromEntries(
    Object.entries(ui.collapses).filter(
      ([id, c]) => now < c.at + COLLAPSE_WAIT_MS && view.collapsed.includes(id) !== c.isCollapsed,
    ),
  )

  const isShown = ({ at }: { at: number }) => messageEndsAt(at, ui.listInput, now) !== null
  const shown = <T extends { at: number }>(byId: Record<string, T>) =>
    Object.fromEntries(Object.entries(byId).filter(([, message]) => isShown(message)))

  return {
    ...ui,
    notes: shown(ui.notes),
    errors: shown(ui.errors),
    notice: ui.notice !== null && isShown(ui.notice) ? ui.notice : null,
    restoring: ui.restoring !== null && now < ui.restoring.at + SETTLED_MS ? ui.restoring : null,
    collapses,
  }
}

/** Sends the demo's replies that are due. */
export function dueDemoReplies(ui: UiState, now: number): UiStep {
  const due = ui.demoReplies.filter(d => d.dueAt <= now)
  const commands: UiCommand[] = due.map(d => ({ kind: 'demo-reply', pressId: d.pressId }))

  return withCommands({ ...ui, demoReplies: ui.demoReplies.filter(d => d.dueAt > now) }, ...commands)
}
