import type { LocalResult, RowNote, LastAction, Finding, PressKind } from '../../types'
import { isAwaitingReply, isFoldingPress } from '../domain/last-actions'
import { isPrRowId, isReplyAction } from '../domain/presses'
import type { RowPress } from '../domain/presses'
import { isAnswered, isAskedAbout } from '../domain/responses'
import { isFailedPress, isMessagePress, pressesOf } from '../domain/kept-presses'
import { retryOf } from './pressed'
import { noteText } from './press-reducer'
import { pendingDeliveryAt, COMPARE_LIMIT_MS, queuedSentAt } from './timing'
import { messageEndsAt, type PressTurns } from './message-ends'
import { isHandedOffDone, isTerminalLike, DOT, deliveryLabel, responseLabel } from './rows'
import type { Look, RowView, RowState, SendStep } from './rows'
import { responseWords } from './response'
import type { SessionView } from './session-view'
import type { ViewInput } from './view'
import { DONE_LABELS, workingLabel } from './press-words'

export type Feedback =
  | { is: 'done'; label: string; at: number; isHandedStep?: true; isStillWaiting?: true }
  /** `isHandoff` is a hand-off's work, which can run for minutes, so it does not hold the tab's other rows in place. */
  | { is: 'working'; label: string; at: number; isHandoff?: true }
  | { is: 'stillOpen'; at: number }
  | { is: 'noComparison'; at: number }
  /** The labels of a message on its way read as the row draws them, from `pressLabel`, as "Queued: Fix" or "↳ Queued: Yes". */
  | { is: 'sending'; label: string; at: number; sentAt: number }
  | { is: 'queued'; label: string; at: number }
  /** `retry` sends the answer again, since the agent may not have it. */
  | { is: 'unconfirmed'; label: string; at: number; retry?: RowPress }
  | NotSent
  /**
   * An open, copy or scroll's result. `talkOutSince` is when the row's latest talk press still waiting on its reply
   * under the result began. `unsent` is the row's message that was not sent, which the result does not replace.
   */
  | { is: 'local'; result: LocalResult; talkOutSince?: number; unsent?: NotSent }
  | { is: 'note'; note: RowNote['note']; at: number }
  | { is: 'closed'; label: string; at: number }

type NotSent = { is: 'notSent'; reason: string; retry: RowPress | null }

/** The message a row's status says was not sent: the status itself, or the one an open's result shows beside. */
export const notSentOf = (f: Feedback | null): NotSent | null =>
  f?.is === 'notSent' ? f : f?.is === 'local' ? (f.unsent ?? null) : null

/** `f`, the status of a press just made on a row, with the message `saved`, the row's status before it, says was not sent. */
export function besideNotSent(f: Feedback, saved: Feedback | null): Feedback {
  const unsent = notSentOf(saved)

  return f.is === 'local' && unsent ? { ...f, unsent } : f
}

/** A press result's text on a row with no row view, as a PR row. A row whose mark says done shows a done result's bare label. */
export function markedFeedbackText(f: Feedback, isMarkDone: boolean, look: Look): string {
  return f.is === 'done' && isMarkDone ? f.label : feedbackText(f, look)
}

/** A handed-off row's ✓ leads its result line, so its result reads without its own ✓. */
export function rowFeedbackText(row: RowView, look: Look, f = row.feedback): string | null {
  if (!f) return null
  const there = row.otherMachine?.name ?? null
  if (!isHandedOffDone(row)) return feedbackText(f, look, there)

  return f.is === 'done'
    ? f.label
    : f.is === 'local' && !f.unsent
      ? localText(f.result, look, there)
      : feedbackText(f, look, there)
}

/**
 * When a row's press under way began, or null while none is: its talk press waits on the agent's reply, its message is
 * sending, or its open or copy runs. A settled row on its tab that was still in place when the press began waits for it
 * to end, so nothing shifts under the row being worked on. A queued or unconfirmed message does not count, since it can
 * wait a whole turn or for good. A message held for Cancel counts from when its host sent it, so a row that folded while
 * it was held does not come back.
 */
export function pressUnderWaySince(f: Feedback | null): number | null {
  if (f?.is === 'sending') return f.sentAt
  if (f?.is === 'working') return f.at
  if (f?.is !== 'local') return null

  return f.talkOutSince ?? (f.result.state === 'pending' ? f.result.at : null)
}

/** `pressUnderWaySince` for the PRs tab's hold on its settled rows. A hand-off's work can run for minutes, so it does not hold them. */
export function prTabHoldSince(f: Feedback | null): number | null {
  return f?.is === 'working' && f.isHandoff === true ? null : pressUnderWaySince(f)
}

type Status = { press: LastAction; f: Feedback }

const isWaiting = (f: Feedback): f is Extract<Feedback, { is: 'working' | 'sending' | 'queued' }> =>
  f.is === 'working' || f.is === 'sending' || f.is === 'queued'

/** Whether the row's message is still on its way to the agent, or the agent's reply to it is. */
const isMessageUnderWay = (f: Feedback | null): boolean =>
  f !== null && (isWaiting(f) || (f.is === 'local' && f.talkOutSince !== undefined))

/**
 * Whether `row` of Asks needs nothing from the person for now. A question or task they answered does not, nor does a
 * row whose message is under way, unless that message only asks about it, as Explain does. A pull request's row says by
 * its own state whether the agent has it.
 */
export function isWithAgent(row: RowView, lastActions: SessionView['lastActions']): boolean {
  if (row.type === 'pr') return isMessageUnderWay(row.feedback)
  const last = lastActions[row.id]

  return !isAskedAbout(last) && (isMessageUnderWay(row.feedback) || isAnswered(last, row.item))
}

/**
 * The status a row shows of its presses' own, newest first. The latest open, copy or re-run comes before a message. Then
 * comes a message that failed after a later press, since the person has not been told. A press that is over gives way to
 * an earlier one whose message nothing confirmed, then to one still under way.
 */
function shownOf(statuses: readonly Status[]): Feedback | null {
  const [newest] = statuses
  if (newest === undefined || newest.f.is === 'local') return newest?.f ?? null
  const failed = statuses.find(({ press }) => isMessagePress(press) && isFailedPress(press))
  const isOver = newest.f.is === 'done' || newest.f.is === 'stillOpen' || newest.f.is === 'noComparison'
  const unconfirmed = statuses.find(({ f }) => f.is === 'unconfirmed')
  const underWay = statuses.find(({ f }) => isWaiting(f) || f.is === 'local')
  const earlier = isOver ? (unconfirmed ?? underWay) : undefined

  return (failed ?? earlier ?? newest).f
}

/** What a row shows of its last action, whose presses each say their own status by `pressStatus`. */
export function feedbackOf(
  id: string,
  last: LastAction | undefined,
  note: RowNote | undefined,
  turns: PressTurns,
  now: number,
  reportedAt?: number,
): Feedback | null {
  const isNoteShown = note !== undefined && messageEndsAt(note.at, turns.listInput ?? null, now) !== null
  if (isNoteShown && note.at >= Math.max(last?.at ?? 0, last?.result?.at ?? 0))
    return { is: 'note', note: note.note, at: note.at }
  const statuses = pressesOf(last).flatMap((press): Status[] => {
    const f = pressStatus(id, press, turns, now, reportedAt)

    return f ? [{ press, f }] : []
  })
  const shown = shownOf(statuses)
  if (shown?.is !== 'local') return shown
  const talk = statuses.flatMap(({ press, f }) => (press.kind === 'talk' && isWaiting(f) ? [f] : []))[0]
  const talkOutSince = talk?.is === 'sending' ? talk.sentAt : talk?.at
  const unsent = statuses.map(({ f }) => f).find(f => f.is === 'notSent')

  return { ...shown, ...(talkOutSince === undefined ? {} : { talkOutSince }), ...(unsent ? { unsent } : {}) }
}

/** What one press on row `id`, as `pressesOf` gives it, says by itself. Null once an open, copy or re-run is done and has shown it. */
export function pressStatus(
  id: string,
  last: LastAction,
  turns: PressTurns,
  now: number,
  reportedAt?: number,
): Feedback | null {
  if (last.kind === 'local') {
    const { result } = last
    const isOver = result?.state === 'done' && messageEndsAt(result.at, turns.listInput ?? null, now) === null
    return result && !isOver ? { is: 'local', result } : null
  }
  const delivery = last.delivery
  const pending = pendingDeliveryAt(last, now)
  if (pending === 'waiting') return { is: 'queued', label: pressLabel('waiting', last), at: last.at }
  if (pending === 'queued') return { is: 'queued', label: pressLabel('queued', last), at: last.at }
  if (pending === 'unconfirmed') {
    const retry = last.action === 'answer' ? retryOf(id, last) : null
    return { is: 'unconfirmed', label: pressLabel('unconfirmed', last), at: last.at, ...(retry ? { retry } : {}) }
  }
  if (delivery?.state === 'failed') return { is: 'notSent', reason: delivery.reason, retry: retryOf(id, last) }
  const isAwaiting = last.repliedAt === undefined && isAwaitingReply(last, turns)
  const isUnreported = last.action === 'compare' && !(reportedAt !== undefined && reportedAt >= last.at)
  const isPastLimit = now - last.at >= COMPARE_LIMIT_MS
  const working = workingLabel(last.action, last.text)
  const isHandoffWorking = last.kind === 'handoff' && isPrRowId(id) && last.repliedAt === undefined
  const isWorking = last.kind === 'talk' || isHandoffWorking
  if (isWorking && working && (isAwaiting || (isUnreported && !isPastLimit)))
    return {
      is: 'working',
      label: working,
      at: last.at,
      ...(last.kind === 'handoff' ? { isHandoff: true as const } : {}),
    }
  if (pending === 'sending')
    return {
      is: 'sending',
      label: pressLabel('sending', last),
      at: last.at,
      sentAt: queuedSentAt(last),
    }
  if (isUnreported) return { is: 'noComparison', at: last.at }
  if (!isAwaiting && !isPrRowId(id) && isFoldingPress(id, last)) return { is: 'stillOpen', at: last.at }

  const isHandedStep = last.kind === 'handoff' && last.action.startsWith('step-')

  return {
    is: 'done',
    label: pressLabel('arrived', last),
    at: last.at,
    ...(isHandedStep ? { isHandedStep: true as const } : {}),
    ...(STILL_WAITING_AFTER.has(last.action) ? { isStillWaiting: true as const } : {}),
  }
}

/**
 * The feedback a row draws. A settled row draws only a failed open. A held row draws why it closed, unless a note shows
 * or a reply since then failed.
 */
export function feedbackIn(
  id: string,
  state: RowState,
  last: LastAction | undefined,
  note: RowNote | undefined,
  turns: PressTurns,
  now: number,
  reportedAt?: number,
): Feedback | null {
  const f = feedbackOf(id, last, note, turns, now, reportedAt)
  if (state.is === 'settled') return f?.is === 'local' && f.result.state === 'failed' ? f : null
  if (state.is !== 'held') return f
  const isReplySince = last !== undefined && isReplyAction(last.action) && last.at >= state.at
  const isFailedReply = notSentOf(f) !== null && isReplySince && isFailedPress(last)

  return f?.is === 'note' || isFailedReply ? f : { is: 'closed', label: state.label, at: state.at }
}

export const fixLabel = (f: Pick<Finding, 'kind'>) => (f.kind === 'opportunity' ? 'Do it' : 'Fix')

/** What a press reads once its message arrived, before a reply's words: "Replied", "Explained", or the label pressed. */
export function doneLabel(last: Pick<LastAction, 'action' | 'text'>): string {
  return DONE_LABELS[last.action]?.(last.text) ?? last.text
}

/** What a press reads at each step of its message's way: what the person sent, after the arrow, or the press's own label. */
export function pressLabel(step: SendStep, last: Pick<LastAction, 'action' | 'text' | 'reply'>): string {
  const sent = last.reply ?? (last.action === 'answer' ? last.text : undefined)
  if (sent !== undefined) return responseLabel(step, sent)

  return deliveryLabel(step, step === 'arrived' ? doneLabel(last) : last.text)
}

/** Presses after which their row still waits on the person, as a failing check does after Fix. */
const STILL_WAITING_AFTER = new Set(['check-fix'])

export function isFailure(f: Feedback | null): boolean {
  return notSentOf(f) !== null || (f?.is === 'local' && f.result.state === 'failed')
}

export type FeedbackTone = 'error' | 'muted'

/** A press result's color at rest. A done result starts in the done color and fades to this, as `resultClock` says. */
export const feedbackTone = (f: Feedback | null): FeedbackTone => (isFailure(f) ? 'error' : 'muted')

export type DoneResult = Extract<Feedback, { is: 'done' | 'local' }>

/** Whether a press's result says it was done, with the ✓ that says so in its text or in its row's mark column. */
export function isDoneResult(f: Feedback | null): f is DoneResult {
  return f?.is === 'done' || (f?.is === 'local' && f.result.state === 'done' && f.unsent === undefined)
}

export function hasAge(
  f: Feedback,
): f is Extract<
  Feedback,
  { is: 'done' | 'working' | 'stillOpen' | 'noComparison' | 'sending' | 'queued' | 'unconfirmed' | 'closed' }
> {
  return (
    f.is === 'done' ||
    f.is === 'working' ||
    f.is === 'stillOpen' ||
    f.is === 'noComparison' ||
    f.is === 'sending' ||
    f.is === 'queued' ||
    f.is === 'unconfirmed' ||
    f.is === 'closed'
  )
}

/**
 * When a row's age counts from: its last press, once that press has an age, else `arrivedAt`, when the row arrived.
 * A press out leaves the age as it was until the press is saved, so every look shows the same age while it waits.
 */
export function rowAgeAt<T>(last: Feedback | null, arrivedAt: T): number | T {
  return last && hasAge(last) ? last.at : arrivedAt
}

/** `rowAgeAt` for a row of a session's summary. */
export const summaryAgeAt = (row: { at: number; feedback?: { at?: number } | null }): number =>
  row.feedback?.at ?? row.at

export function isPressOut(f: Feedback | null): boolean {
  return (
    f?.is === 'working' ||
    f?.is === 'sending' ||
    f?.is === 'queued' ||
    f?.is === 'unconfirmed' ||
    (f?.is === 'local' && f.result.state === 'pending')
  )
}

/** What a PR row's buttons read their presses from. */
export type PressState = Pick<ViewInput, 'lastActions' | 'turns' | 'now'>

/**
 * A press status follows the row's title. While the press is out, an open row draws its status, such as "Comparing…",
 * under its buttons instead, so a status that wraps adds a line below them and never moves them. An open, copy or
 * scroll keeps its result there until it clears, done or failed, where "Opening plan.md…" read. A row that still waits
 * after its press, such as a failing check after Fix, keeps its done status there, beside the button that presses
 * again, as a PR block does.
 */
export function isStatusUnderActions(f: Feedback | null, isOpen: boolean): boolean {
  const isDoneStillWaiting = f?.is === 'done' && f.isStillWaiting === true

  return isOpen && (isPressOut(f) || f?.is === 'local' || isDoneStillWaiting)
}

/**
 * The statuses a row draws in its two places, after or under its title and under its buttons. A message that was not
 * sent keeps the title's place on an open row while an open's result shows under the buttons. A closed row has no
 * buttons, so it draws the message alone.
 */
export function statusPlaces(
  f: Feedback | null,
  isOpen: boolean,
): { atTitle: Feedback | null; underActions: Feedback | null } {
  if (f?.is === 'local' && f.unsent) {
    const { unsent, ...result } = f
    return { atTitle: unsent, underActions: isOpen ? result : null }
  }

  return isStatusUnderActions(f, isOpen) ? { atTitle: null, underActions: f } : { atTitle: f, underActions: null }
}

/**
 * Whether a press of `kind` draws no status of its own while it is out, in a look that waits on the host's reply: a Mark
 * press, such as Dismiss, Done, an answer, or Remove or a typed goal's Set on the goal. Its reply changes the row, the PR block
 * or the goal in one move, often closing it, so a status that grew in for it would shrink again with that change, and
 * would turn back as it grew if the reply landed then. Its button draws out in the press's own draw instead, and the
 * reply shows the press. A status the row drew before the press stays as it was. `kind` is null for a press that no
 * plan action makes, such as a typed reply, which keeps its status.
 */
export const holdsStatusWhileOut = (kind: PressKind | null): boolean => kind === 'mark'

/**
 * Whether a row in the terminal and desktop looks draws a press status after its title, unless
 * `isStatusUnderActions` places it under the buttons. A status with an age and a Local result that did not fail
 * do. A failure takes its own line under an open row's title, in the error color, unless it is an open or copy's, which
 * stays under the buttons.
 */
export function isAfterTitle(f: Feedback): boolean {
  return hasAge(f) || (f.is === 'local' && f.result.state !== 'failed')
}

/** Where a copied command runs: on `there`, the session's machine when a look on another computer copied it, else here. */
const runIt = (look: Look, there: string | null) =>
  there !== null
    ? `Run it on ${there}.`
    : isTerminalLike(look)
      ? 'Run it in a terminal, or type ! and paste.'
      : 'Run it in Terminal.'
const VERBS = {
  open: { pending: 'Opening', done: 'Opened', failed: 'open' },
  copy: { pending: 'Copying', done: 'Copied', failed: 'copy' },
  'refresh-prs': { pending: 'Refreshing', done: 'Refreshed', failed: 'refresh' },
  rerun: { pending: 'Starting a re-run of', done: 'Started a re-run of', failed: 'start a re-run of' },
  scroll: { pending: 'Showing', done: 'Shown', failed: 'show' },
}
const doneText = (p: LocalResult['parts'][number]) =>
  p.kind === 'scroll' ? 'Shown in the conversation' : `${VERBS[p.kind].done} ${p.name}`

/** Each part of a finished result in words, as "Could not refresh PR #12: gh could not read it". */
export const partsText = (parts: LocalResult['parts']): string =>
  parts.map(p => (p.error === null ? doneText(p) : `Could not ${VERBS[p.kind].failed} ${p.name}: ${p.error}`)).join(DOT)

function localText(r: LocalResult, look: Look, there: string | null): string {
  const isPrs =
    r.parts.length > 1 &&
    r.parts.every(p => p.kind === 'open' && p.error === null && /^(?:PR #|merge request !)\d+$/.test(p.name))
  const isMrs = r.parts.every(p => p.name.startsWith('merge request'))
  const parts = isPrs ? [{ ...r.parts[0]!, name: `${r.parts.length} ${isMrs ? 'merge requests' : 'PRs'}` }] : r.parts
  if (r.state === 'pending') return `${parts.map(p => `${VERBS[p.kind].pending} ${p.name}`).join(DOT)}…`
  const text = partsText(parts)
  if (r.state === 'failed') return text
  const isCommand = parts.some(p => p.kind === 'copy' && p.isCommand)

  return `${text}${isCommand ? `. ${runIt(look, there)}` : ''}`
}

/**
 * A press result's text in `look`. `there` is the machine the session runs on when a look on another computer shows
 * it, so a copied command's result says to run it there. A place with one line for both reads a message that was not
 * sent, then the open's result.
 */
export function feedbackText(f: Feedback, look: Look, there: string | null = null): string {
  switch (f.is) {
    case 'note':
      return noteText()
    case 'local': {
      const text = `${f.result.state === 'done' ? '✓ ' : ''}${localText(f.result, look, there)}`
      return f.unsent ? `${feedbackText(f.unsent, look)}${DOT}${text}` : text
    }
    case 'sending':
      return f.label
    case 'queued':
      return f.label
    case 'unconfirmed':
      return f.label
    case 'notSent':
      return `Not sent: ${f.reason}`
    case 'done':
      if (responseWords(f.label) !== null) return f.label
      return f.isHandedStep ? `✓ Handed off: ${f.label}` : `✓ ${f.label}`
    case 'working':
      return f.label
    case 'stillOpen':
      return 'Still open'
    case 'noComparison':
      return 'No comparison came back'
    case 'closed':
      return f.label
  }
}
