import type { LastAction, Draft, Closed, UiState } from '../../types'
import { isUndoable } from './pressed'
import { pressesOf } from '../domain/kept-presses'
import { givenAnswers } from '../domain/point-answers'
import { isPrRowId } from '../domain/presses'
import { RUNNING_FRAMES } from './help'
import { textMark } from './marks'
import type { ClosedDelivery, SettledState, RowView, ResultMark } from './rows'
import type { ViewInput } from './view'

/** How long Undo can take back a close or a press. Once it passes, Done tells the agent. */
export const SETTLED_MS = 5120

export const PRESS_GUARD_MS = 400
export const QUEUED_AFTER_MS = 1000
/** How long a Compare press waits for the agent to record the question again after its reply. */
export const COMPARE_LIMIT_MS = 30 * 60_000

/** How long after a hand-off's reply its button waits for a fetch of the PR, before it reads the PR as last fetched. A host with no tab open fetches none. */
export const PR_READ_WAIT_MS = 60_000

/**
 * When the next press that changes with the clock alone changes, so a look can redraw then: a Compare press reaching its
 * limit, or a PR hand-off's button ending its wait for a fetch.
 */
export function timedChangeAt(lastActions: Record<string, LastAction>, now: number): number | null {
  const ends = Object.entries(lastActions)
    .flatMap(([id, last]) => pressesOf(last).map(press => ({ id, press })))
    .flatMap(({ id, press }) => {
      if (press.action === 'compare') return [press.at + COMPARE_LIMIT_MS]
      const isHandOff = press.kind === 'handoff' && isPrRowId(id)

      return isHandOff && press.repliedAt !== undefined ? [press.repliedAt + PR_READ_WAIT_MS] : []
    })
    .filter(at => at > now)

  return ends.length > 0 ? Math.min(...ends) : null
}

/** When a queued message left: the host's send for one held for Cancel, else the press that sent it. */
export function queuedSentAt(last: LastAction): number {
  return last.delivery?.state === 'queued' ? (last.delivery.sentAt ?? last.at) : last.at
}

function isQueuedAt(last: LastAction | undefined, now: number): boolean {
  return last?.delivery?.state === 'queued' && now - queuedSentAt(last) >= QUEUED_AFTER_MS
}

/** Whether a sent message waits in the inbox until the person writes their next one, as after a stopped turn. */
export function isUnsent(last: LastAction): boolean {
  return last.delivery?.state === 'held' && last.delivery.waitsForMessage === true
}

/**
 * A send still on its way, or held for Cancel before it leaves. For its first QUEUED_AFTER_MS after it was sent, a queued
 * send reads as sending, so a send that the agent takes at once never reads Queued. None reads as delivered, so none
 * draws a ✓.
 */
export function pendingDeliveryAt(last: LastAction | undefined, now: number): ClosedDelivery {
  if (last?.delivery?.state === 'held') return last.delivery.waitsForMessage ? 'waiting' : 'held'
  if (last?.delivery?.state === 'unconfirmed') return 'unconfirmed'
  if (last?.delivery?.state !== 'queued') return null
  return isQueuedAt(last, now) ? 'queued' : 'sending'
}

/** How long the inbox opens on the tab the person left it on. After that it opens on Asks while a row waits there. */
export const TAB_KEPT_MS = 60_000

/** How long the list stays in use after the person's last press, key, click or pointer move on it. */
export const FOLD_QUIET_MS = 1000

/**
 * The person's latest run of input on the list: when it began, and its last input. A gap of FOLD_QUIET_MS ends a run,
 * except while `isOnNote` says the pointer rests on the Status page's note.
 */
export type ListInput = { since: number; last: number; isOnNote?: true }

/** `input` with one more input at `at`. */
export function withListInput(input: ListInput | null, at: number): ListInput {
  const isSameRun = input !== null && (input.isOnNote || at - input.last < FOLD_QUIET_MS)

  return isSameRun ? { ...input, last: Math.max(at, input.last) } : { since: at, last: at }
}

/**
 * How long a report of input from another device counts past its time. The device reports twice a second while the person
 * uses its list, and over a slow link two reports can come more than `FOLD_QUIET_MS` apart.
 */
const REPORT_LATE_MS = 500

/** `input` with one more report, at `at`, that the person uses the list on another device. */
export function withReportedInput(input: ListInput | null, at: number): ListInput {
  return { ...withListInput(input, at), last: at + REPORT_LATE_MS }
}

/** `input` as the pointer moves onto the Status page's note, or off it, at `at`. */
export function withPointerOnNote(input: ListInput | null, isOnNote: boolean, at: number): ListInput {
  const { since, last } = withListInput(input, at)

  return isOnNote ? { since, last, isOnNote } : { since, last }
}

/**
 * When the person's use of the list ends if they do nothing more. A pointer that rests on the note uses it until it
 * leaves, which is now at the earliest.
 */
export const listUseEndsAt = ({ last, isOnNote }: ListInput, now: number): number =>
  (isOnNote ? Math.max(last, now) : last) + FOLD_QUIET_MS

/** Whether the person has been using the list without a break since `at`, so a row due then waits to fold. */
export function isListInUseSince(input: ListInput | null, at: number, now: number): boolean {
  return input !== null && now < listUseEndsAt(input, now) && input.since <= at
}

/** A time the person could not see the tab the look shows. `to` is null while it lasts. */
export type TimeAway = { from: number; to: number | null }

/** Whether something at `at` happened while the person could not see the tab. */
function isUnseenAt(at: number, timesAway: readonly TimeAway[] | undefined): boolean {
  return timesAway?.some(({ from, to }) => at >= from && (to === null || at < to)) ?? false
}

/**
 * What a look holds in place besides the session: the rows replies hold, the rows closed while it shows them, and the
 * person's input on the list, which keeps due rows from folding under it.
 */
export type Holds = Pick<
  ViewInput,
  'replies' | 'drafted' | 'discarded' | 'shownSince' | 'timesAway' | 'listInput' | 'undoShown' | 'undoOut'
>

export const NO_HOLDS: Holds = { replies: {}, discarded: {}, shownSince: null, listInput: null }

/**
 * Whether the look has shown its tab since `at`. Every row that closed or was pressed since then can still be drawn in
 * place, as `isSettledInPlace` says, so a prune keeps its record.
 */
export function isShownSince(at: number, shownSince: number | null): boolean {
  return shownSince !== null && at >= shownSince
}

/** When a look showed its tab from, and the times since then the person could not see it. */
type Sight = { shownSince: number | null; timesAway?: readonly TimeAway[] }

/** Whether the person could see the look's tab at `at`. */
export function isSeenAt(at: number, { shownSince, timesAway }: Sight): boolean {
  return isShownSince(at, shownSince) && !isUnseenAt(at, timesAway)
}

/** When the person last came to the tab the look shows, or null while they cannot see it. */
export function lastCameAt({ shownSince, timesAway = [] }: Sight): number | null {
  const last = timesAway.at(-1)

  return last === undefined ? shownSince : last.to
}

/** From when the person could see the look's tab without a break up to `at`, or null when they could not see it then. */
export function seenFrom(at: number, sight: Sight): number | null {
  if (sight.shownSince === null || !isSeenAt(at, sight)) return null
  const returns = (sight.timesAway ?? []).flatMap(({ to }) => (to !== null && to <= at ? [to] : []))

  return Math.max(sight.shownSince, ...returns)
}

/** What says when a settled row comes due. */
type Due = Pick<SettledState, 'at' | 'offersUndo'>

/**
 * When a settled row comes due to fold: `settleWindowMs` after it settled. One that never offered Undo or Cancel comes
 * due sooner, at a message the person typed after it. What happens later never moves it, so a hold that began after the
 * row folded cannot bring it back.
 */
function foldDueAt({ at, offersUndo }: Due, lastTypedMessageAt: number | null, settleWindowMs: number): number {
  const windowEndsAt = at + settleWindowMs
  const isTypedSince = lastTypedMessageAt !== null && lastTypedMessageAt > at

  return isTypedSince && !offersUndo ? Math.min(lastTypedMessageAt, windowEndsAt) : windowEndsAt
}

/** Whether a press still under way, begun at `pressOutSince`, had begun by `at`, so a row due then waits for it to end. */
function isPressOutSince(pressOutSince: number | null, at: number): boolean {
  return pressOutSince !== null && pressOutSince <= at
}

/** What keeps the list from moving: the oldest press still under way on the row's tab, and the person's input. */
type ListUse = Pick<ViewInput, 'listInput' | 'now'> & { pressOutSince: number | null }

/**
 * Whether what came due at `dueAt` waits before it moves the list: while a press begun by then is still out on the tab,
 * and while the person has been using the list since before then, until they stop for FOLD_QUIET_MS. What begins after
 * `dueAt` holds nothing.
 */
export function waitsForQuiet(dueAt: number, { pressOutSince, listInput, now }: ListUse): boolean {
  return isPressOutSince(pressOutSince, dueAt) || isListInUseSince(listInput, dueAt, now)
}

/** The earliest of `times`, or null when none is known. */
export function earliestOf(times: (number | null)[]): number | null {
  const known = times.filter((t): t is number => t !== null)

  return known.length > 0 ? Math.min(...known) : null
}

/**
 * What places a settled row: the look's showing and the person's input from the view's input, and when the oldest press
 * still under way on a row of the row's tab began, which `inboxView` works out, or null while none is.
 */
export type Placing = Pick<
  ViewInput,
  'shownSince' | 'timesAway' | 'lastTypedMessageAt' | 'listInput' | 'now' | 'settleWindowMs' | 'undoShown' | 'undoOut'
> & { pressOutSince: number | null }

/**
 * Whether a row's message is still on its way to the agent: held for Cancel, or sent and not yet taken. Every look and
 * the view read this one test. A held message counts from its press until its host records the send, so the row keeps
 * its place through the moment Cancel ends, when a redraw can come before the release. A message that was refused or
 * could not be confirmed is not on its way.
 */
export function isSendOnItsWay(delivery: ClosedDelivery): boolean {
  return delivery === 'held' || delivery === 'waiting' || delivery === 'sending' || delivery === 'queued'
}

/**
 * Whether a settled row stays in place, with its result. A row whose message is on its way stays until the agent takes
 * the message, whichever tab the look shows, unless the message left after the row came due. Any other row stays while
 * the look shows the tab it settled on, until it comes due by `foldDueAt`, and leaves the list then. A due row waits
 * while a press begun before it came due is still out on a row of its tab, and while the person has been using the list
 * since before then, until they stop for FOLD_QUIET_MS, so nothing moves under a press. A hold keeps only a row that has
 * not left yet: a press, input or message that begins after the row came due does not bring it back. `sentAt` is when a
 * message that did not leave at its press left, as a Done message does. A row whose Undo the look still shows, named by
 * `id` in `undoShown`, stays too. Leaving the tab, by switching tab or closing the inbox, takes a row with no message on
 * its way off the list at once, and one that settled while the person could not see the tab is gone when they see it
 * again.
 */
export function isSettledInPlace(
  state: Due & Pick<SettledState, 'delivery' | 'sentAt'>,
  { shownSince, timesAway, lastTypedMessageAt, listInput, now, settleWindowMs, undoShown, pressOutSince }: Placing,
  id?: string,
): boolean {
  const dueAt = foldDueAt(state, lastTypedMessageAt, settleWindowMs)
  const isUndoShown = id !== undefined && (undoShown ?? []).includes(id)
  const isWaitingOnItsMessage = isSendOnItsWay(state.delivery) && (state.sentAt ?? state.at) <= dueAt
  const isWaiting = now < dueAt || isUndoShown || waitsForQuiet(dueAt, { pressOutSince, listInput, now })

  return isWaitingOnItsMessage || (isSeenAt(state.at, { shownSince, timesAway }) && isWaiting)
}

/**
 * Whether the space of a settled row's Undo or Cancel stays although the button is gone, so no row moves under the
 * person while they use the list. The space closes by the rule that folds the row, so when both go they go in one move.
 */
export function keepsUndoSpace(
  state: Due & Pick<SettledState, 'canUndo'>,
  { lastTypedMessageAt, listInput, now, settleWindowMs, pressOutSince }: Omit<Placing, 'shownSince'>,
): boolean {
  const dueAt = foldDueAt(state, lastTypedMessageAt, settleWindowMs)

  const isWaiting = now < dueAt || waitsForQuiet(dueAt, { pressOutSince, listInput, now })

  return state.offersUndo && !state.canUndo && isWaiting
}

/**
 * When the next of `settled` can fold, or close the space of its Undo or Cancel, so a look redraws then: a row's due
 * time, or the end of the person's use of the list. A row that waits on its message or on a press folds when that
 * changes, which redraws anyway. Null when nothing comes due on the clock.
 */
export function nextFoldAt(
  settled: (Due & Pick<SettledState, 'delivery'>)[],
  {
    lastTypedMessageAt,
    listInput,
    now,
    settleWindowMs,
  }: Pick<Placing, 'lastTypedMessageAt' | 'listInput' | 'now' | 'settleWindowMs'>,
): number | null {
  const times = settled.flatMap(state => {
    const dueAt = foldDueAt(state, lastTypedMessageAt, settleWindowMs)
    if (dueAt > now) return [dueAt]
    const quietAt = listInput === null ? null : listInput.last + FOLD_QUIET_MS
    const isQuietLater = quietAt !== null && quietAt > now
    const hasUndoSpace = state.offersUndo && isListInUseSince(listInput, dueAt, now)

    return isQuietLater && (hasUndoSpace || !isSendOnItsWay(state.delivery)) ? [quietAt] : []
  })

  return times.length > 0 ? Math.min(...times) : null
}

/**
 * Whether a look drawing from a view it read before switching tabs still draws `row`. The view it reads next leaves a
 * settled row out once the look shows its tab from after the row settled, unless its message is on its way, so the row
 * goes without being drawn first.
 */
export function isDrawnInPlace(
  { state }: Pick<RowView, 'state'>,
  shownSince: number | null,
  timesAway?: readonly TimeAway[],
): boolean {
  return state.is !== 'settled' || isSendOnItsWay(state.delivery) || isSeenAt(state.at, { shownSince, timesAway })
}

/** The discards a look keeps: a discard keeps its row folded for as long as the row could stay in place. */
export function keptDiscards(discarded: Record<string, number>, shownSince: number | null): Record<string, number> {
  return Object.fromEntries(Object.entries(discarded).filter(([, at]) => isShownSince(at, shownSince)))
}

/** Whether `d` answers a point: an OK, or a comment that has words. */
export const hasAnswers = (d: Draft) => Object.keys(givenAnswers(d.points)).length > 0

export const hasWords = (d: Draft) => d.text.trim() !== '' || hasAnswers(d)

/** Whether the person typed the words draft `d` holds, which a field opened with a seed starts without. */
export const hasTypedWords = (d: Draft) => (d.text.trim() !== '' && d.text !== d.seed) || hasAnswers(d)

/** The rows whose draft holds words. */
export function draftedRows(drafts: Record<string, Draft>): string[] {
  return Object.keys(drafts).filter(id => drafts[id] !== undefined && hasWords(drafts[id]))
}

/** The row the person is writing on: the one whose field is open, else the question whose points page is. */
export const writingOn = (ui: Pick<UiState, 'typing' | 'pointsPage'>): string | null =>
  ui.typing ?? ui.pointsPage?.id ?? null

/** The row the person is writing on and each row whose draft holds words. Opening a field gives its row a draft. */
export function heldReplies(ui: Pick<UiState, 'typing' | 'pointsPage' | 'drafts'>): Record<string, number> {
  const writing = writingOn(ui)

  return Object.fromEntries(
    Object.entries(ui.drafts).flatMap(([id, d]) => (id === writing || hasWords(d) ? [[id, d.since]] : [])),
  )
}

export function isUndoLeft(at: number, now: number, settleWindowMs: number): boolean {
  return now - at < settleWindowMs
}

/** Whether Cancel can still take back the message at `delivery`: for as long as it waits for the person's next message. */
export function canCancelHeld(delivery: ClosedDelivery, at: number, now: number, settleWindowMs: number): boolean {
  return delivery === 'waiting' || (delivery === 'held' && isUndoLeft(at, now, settleWindowMs))
}

/** Whether Undo can still take back a close made at `at`. */
export function canUndoClose(
  closed: Pick<Closed, 'how' | 'isSentToAgent'>,
  at: number,
  now: number,
  settleWindowMs: number,
): boolean {
  return isUndoable(closed) && isUndoLeft(at, now, settleWindowMs)
}

export const RUNNING_FRAME_MS = 300

/** One pulse of a running mark, which the Codex tab and the desktop pane draw as a fade. */
export const RUNNING_PULSE_MS = RUNNING_FRAMES.length * RUNNING_FRAME_MS

/** A running row's mark at `now`. Every mark on a page takes its frame from the clock, so all of them move together. */
export function runningMark(now: number): string {
  return RUNNING_FRAMES[Math.floor(now / RUNNING_FRAME_MS) % RUNNING_FRAMES.length]!
}

/** A result mark's glyph in the text looks at `now`. A blank mark keeps its place, so the result stays put when its mark arrives. */
export function resultGlyph(mark: ResultMark, now: number): string {
  return mark.isRunning ? runningMark(now) : textMark(mark.text) || ' '
}
