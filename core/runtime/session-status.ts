import { linkDialogs } from '../domain/dialogs'
import { isBlankLedger } from '../domain/ledger'
import { reopenItem } from '../domain/ledger-close'
import { answersInFlight, withArrivedReplies, withRepliesOnTheirWay } from '../domain/closed-answers'
import { applyCatchUp, withoutNewAsks, withPushesNamed } from '../domain/ledger-update'
import { conversationRead } from '../domain/conversation'
import { isAskingIn, withArrivedPoints } from '../domain/point-sends'
import { sliceHead } from '../domain/text'
import type { Update } from '../domain/reply-parse'
import type { AskBelow } from '../domain/ask-match'
import { lookEnded, lookReported, lookStarted } from '../domain/status-children'
import type { ReportedLook, ShownRows } from '../domain/status-children'
import { applyStatus } from '../domain/status-ops'
import { withoutAnsweredSteps } from '../domain/status-steps'
import { openStatusPrs } from '../domain/status-prs'
import type { StatusPrs } from '../domain/status-prs'
import type { StatusAnswer } from '../domain/status'
import { linksOfOpen } from '../domain/status-work-links'
import { endedLinkedPrs } from '../view/pr-ended'
import type { Ledger, Milestone, SessionStatus, StatusFailure, Session } from '../../types'
import type { ListInput } from '../view/timing'
import { choicesListed, heldAnswerReleased, lookInput, noteShown } from './session-presence'

/**
 * Whether a Status call made for `appliedAfter` applied turns may still write. It may not when the session now has
 * fewer applied turns, since it was replaced by one that never applied that update, or when a call made for more
 * turns already wrote, since Codex update processes can run their Status calls in either order.
 */
export function isStatusCallCurrent(s: Session, appliedAfter: number): boolean {
  return s.presence.turnsApplied >= appliedAfter && s.overviewTurn <= appliedAfter
}

/**
 * The session's PRs as a Status answer applies. The link of an ended PR goes only when the call read it as ended, in
 * `readEnded`, so one that merged while the call ran is left for the next call to read.
 */
export function statusPrsOf(
  s: Pick<Session, 'ledger' | 'prViews' | 'lastActions'>,
  readEnded: readonly string[] = endedLinkedPrs(s).map(pr => pr.ref),
): StatusPrs {
  const ended = endedLinkedPrs(s).map(pr => pr.ref)

  return { open: openStatusPrs(s), ended: new Set(ended.filter(ref => readEnded.includes(ref))) }
}

/**
 * The Status after an answer, without the lines it wrote that still wait on an ask the person closed after `readAt`,
 * while the call ran.
 */
function withLateAnswers(
  s: Session,
  applied: SessionStatus,
  readAt: number,
  askIds: ReadonlySet<string>,
): SessionStatus {
  const closedLate = new Set(s.ledger.closed.filter(c => c.at > readAt).map(c => c.id))
  const links = linksOfOpen(s.ledger.overview?.askSubjects ?? {}, closedLate)

  return withoutAnsweredSteps(applied, links, askIds)
}

/**
 * Writes the Status call's answer for an update that is already applied. `appliedAfter` is the session's
 * `turnsApplied` when the update landed. The answer is dropped unless `isStatusCallCurrent`. A saved failure stays
 * until a catch-up call writes (`isCatchUp` also covers a run that cannot catch up), since only a catch-up reads the exchange the failed call missed. `readAt` is when the call read the
 * Status. `readSetAt` is when the goal the call read was set, and `readRemovedAt` when the person made the removal it read.
 * `readEnded` are the linked PRs it read as merged or closed, `readReleasedAt` the goal's `releasedSetAt` it read,
 * and `readMilestones` the milestones it read.
 */
export function appliedStatus<S extends Session>(
  s: S,
  answer: StatusAnswer,
  appliedAfter: number,
  now: number,
  readSetAt: number | null = s.ledger.overview?.goal?.setAt ?? null,
  isCatchUp = false,
  readAt: number | null = now,
  readRemovedAt: number | null = s.ledger.overview?.goalRemoved?.removedAt ?? null,
  readEnded?: readonly string[],
  readReleasedAt: number | null = s.ledger.overview?.goal?.releasedSetAt ?? null,
  readMilestones: readonly Milestone[] = s.ledger.overview?.milestones ?? [],
): S {
  if (!isStatusCallCurrent(s, appliedAfter)) return s
  const askIds = new Set(s.ledger.items.map(i => i.id))
  const applied = applyStatus(
    s.ledger.overview,
    answer,
    now,
    askIds,
    readSetAt,
    readRemovedAt,
    statusPrsOf(s, readEnded),
    readReleasedAt,
    readMilestones,
  )
  const overview = applied && withLateAnswers(s, applied, readAt ?? now, askIds)

  return {
    ...s,
    ledger: {
      ...s.ledger,
      overview: overview && { ...overview, lastCallReadAt: readAt },
    },
    overviewFailure: isCatchUp ? null : s.overviewFailure,
    lastOverviewCallAt: now,
    overviewTurn: appliedAfter,
  }
}

/** How much of a refused Status answer a failure keeps. */
const REFUSED_ANSWER_CHARS = 500

/**
 * Saves why the Status call for an applied update wrote nothing: `text` is its last answer, or null when it gave
 * none. `appliedAfter` drops the failure as `appliedStatus` drops an answer. A failed catch-up adds one to the
 * standing failure's `catchUpsFailed`.
 */
export function failedStatus<S extends Session>(
  s: S,
  text: string | null,
  appliedAfter: number,
  now: number,
  isCatchUp = false,
): S {
  if (!isStatusCallCurrent(s, appliedAfter)) return s
  const before = s.overviewFailure
  const tries = isCatchUp
    ? { catchUpsFailed: (before?.catchUpsFailed ?? 0) + 1, catchUpTurn: s.presence.turnsStarted }
    : before?.catchUpsFailed
      ? { catchUpsFailed: before.catchUpsFailed, catchUpTurn: before.catchUpTurn ?? 0 }
      : {}
  const failure: StatusFailure =
    text === null
      ? { at: now, cause: 'no-answer', answer: null, ...tries }
      : { at: now, cause: 'refused', answer: sliceHead(text, REFUSED_ANSWER_CHARS), ...tries }

  return { ...s, overviewFailure: failure, lastOverviewCallAt: now, overviewTurn: appliedAfter }
}

/** How long a running turn goes between Status calls. */
export const STATUS_REFRESH_MS = 10 * 60_000

/**
 * The session with a Status call claimed for the running turn, when `STATUS_REFRESH_MS` has passed since the
 * last Status call and since the turn started. Unchanged otherwise, so a host that gets a new session back runs the
 * call, and two events in a row claim it once.
 */
export function claimedStatusRefresh<S extends Session>(s: S, now: number): S {
  const { isTurnRunning, turnStartedAt } = s.presence
  const times = [s.lastOverviewCallAt, turnStartedAt].filter((t): t is number => t !== null)
  const isDue = isTurnRunning && times.length > 0 && now - Math.max(...times) >= STATUS_REFRESH_MS

  return isDue ? { ...s, lastOverviewCallAt: now } : s
}

/**
 * Whether the ledger or the Status may have missed a turn: a failed or behind update, turns that started with no
 * exchange waiting, or a failed Status call while a new exchange waits. A running turn is left out or the read waits for it to end. A Status failure catches up at the next reply. After each failed catch-up, the next waits twice as many
 * turns: 2, then 4, then 8.
 */
export function needsCatchUp(s: Session): boolean {
  const { presence } = s
  const hasUnappliedTurn =
    s.pending.length === 0 && s.turn.person === null && presence.turnsStarted > presence.turnsApplied
  const failure = s.overviewFailure
  const isStatusCatchUpDue =
    failure !== null &&
    (!failure.catchUpsFailed || presence.turnsStarted - (failure.catchUpTurn ?? 0) >= 2 ** failure.catchUpsFailed)
  const hasMissedStatus = isStatusCatchUpDue && (s.pending.length > 0 || hasUnappliedTurn)

  return presence.ledgerState !== 'current' || hasUnappliedTurn || hasMissedStatus
}

/** Whether a host that cannot read the whole conversation still has something to run: an exchange, or a ledger that is not current. */
export function needsUpdate(s: Session): boolean {
  return s.pending.length > 0 || s.presence.ledgerState !== 'current'
}

export type Looked = { ledger: Ledger } & Pick<Session, 'presence' | 'lastActions' | 'heldRows' | 'typed'>

/** The Status tab is shown: a look starts. */
function lookStartedOn<S extends Looked>(s: S, now: number): S {
  const isNewLook = s.ledger.overview !== null && s.ledger.overview.look === null

  return statusChanged(isNewLook ? heldAnswerReleased(s) : s, o => lookStarted(o, now))
}

/**
 * The Status tab stopped being shown at `at`: the look ends, and counts the subjects `shown` names as seen. `listInput`
 * is the person's use of the page then.
 */
export function lookEndedOn<S extends Looked>(
  s: S,
  at: number,
  shown: ShownRows,
  listInput: ListInput | null = lookInput(s),
): S {
  const look = s.ledger.overview?.look ?? null
  const ended = statusChanged(s, o => lookEnded(o, at, shown))

  return look === null ? ended : noteShown(ended, look.startedAt, at, at, listInput)
}

/** Counts a look another program reported, as the Herdr look does, and keeps the look this host has in progress. */
export function lookReportedOn<S extends Looked>(s: S, look: ReportedLook): S {
  return noteShown(
    choicesListed(
      statusChanged(s, o => lookReported(o, look)),
      Object.keys(look.shown),
    ),
    look.startedAt,
    look.endedAt,
    Math.min(look.endedAt, look.drawnWrittenAt),
    look.listInput ?? null,
  )
}

/** The session with its Status after `change`, or the same session when the Status did not change. */
export function statusChanged<S extends { ledger: Ledger }>(
  s: S,
  change: (o: SessionStatus | null) => SessionStatus | null,
): S {
  const overview = change(s.ledger.overview)

  return overview === s.ledger.overview ? s : { ...s, ledger: { ...s.ledger, overview } }
}

/**
 * Starts a look while the Status is shown, and ends it otherwise, with the rows `shown` says it showed and `listInput`
 * as `lookEndedOn` reads it.
 */
export function withLook<S extends Looked>(
  s: S,
  isStatusShown: boolean,
  now: number,
  shown: ShownRows,
  listInput?: ListInput | null,
): S {
  return isStatusShown ? lookStartedOn(s, now) : lookEndedOn(s, now, shown, listInput)
}

/** `s` with the person's use of the page in the look under way. */
export const withLookInput = <S extends Looked>(s: S, listInput: ListInput | null): S =>
  statusChanged(s, o => (o?.look ? { ...o, look: { ...o.look, listInput } } : o))

/** Whether the session has anything recorded: an applied update, an item, a finding or a Status. */
export function hasLedger(s: Session): boolean {
  return !isBlankLedger(s.ledger)
}

/**
 * The ledger of `s` for a session that does not take over its presses. An answer or a later reply whose message is not
 * known to have reached the agent has its question open again.
 */
export function ledgerWithoutPresses(s: Session): Ledger {
  const inFlight = answersInFlight(s.ledger.closed, s)
  const reopened = [...inFlight].reduce(reopenItem, withArrivedReplies(s.ledger, s.lastActions))

  return withArrivedPoints(reopened, s.lastActions)
}

/**
 * A forked conversation continues its parent's ledger: items, findings, Status and closed records, and the agent's task list. It takes
 * nothing else, since presses, queued messages, the stop and the running turn belong to the parent. An answer whose
 * message is unsent or still sending in the parent is open again in the fork: Undo or a failed send in the parent can
 * still take it back, and the fork's agent never gets it. The same goes for an answer to one of a question's points. A fork that already has turns or a Status keeps its own.
 */
export function forkedFrom<S extends Session>(child: S, parent: Session): S {
  if (!isBlankLedger(child.ledger)) return child

  return { ...child, ledger: ledgerWithoutPresses(parent), hostTasks: parent.hostTasks }
}

/** Whether the inbox has recorded nothing of the session: no turn counted, no exchange waiting, an empty ledger. */
export function isUnseen(s: Session): boolean {
  const { ledger } = s

  return (
    s.presence.turnsStarted === 0 &&
    s.presence.ledgerState === 'current' &&
    s.pending.length === 0 &&
    isBlankLedger(ledger)
  )
}

/** The pending exchange `p` stands for, which a catch-up that began with it covers. */
const pendingKey = (p: Session['pending'][number]) => `${p.turnsStarted}:${p.ex.turn}`

/**
 * A catch-up's answer: its update, the conversation it covers as `flattenConversation` writes it, or null when the host
 * has none, and when it began.
 */
type CatchUpAnswer = { update: Update; conversation: string | null; askedAt: number }

/**
 * Applies the model's answer to a catch-up over the whole conversation, or null when it gave none. `begun` is the
 * session when the catch-up began. The answer covers the exchanges pending then and the turns started then, whether or
 * not it applied, so an exchange that ended during the catch-up still waits. The answer is checked against the
 * conversation, or against those exchanges when there is no conversation. A catch-up that applied clears `failed`,
 * including the warning for a dropped reply, and marks a turn cut off before it began as read. In a delegate session
 * the answer adds no question or task, and it adds none that repeats one of `below`, the open asks of the sessions
 * under this one.
 */
export function appliedCatchUp<S extends Session>(
  s: S,
  begun: Session,
  answer: CatchUpAnswer | null,
  now: number,
  isDelegate: boolean,
  below: readonly AskBelow[] = [],
): S {
  const covered = new Set(begun.pending.map(pendingKey))
  const update = (a: CatchUpAnswer) =>
    isDelegate ? withoutNewAsks(a.update) : withPushesNamed(a.update, s.ledger, s.place?.branch)
  const read = (a: CatchUpAnswer) =>
    a.conversation === null ? begun.pending.map(p => p.ex) : conversationRead(a.conversation)
  const { cutOff } = s.turn
  const isCutOffTurnRead = answer !== null && cutOff?.turnsStarted === begun.turn.cutOff?.turnsStarted

  return linkDialogs({
    ...s,
    ledger: answer
      ? withRepliesOnTheirWay(
          s,
          applyCatchUp(s.ledger, update(answer), read(answer), now, answer.askedAt, below, isAskingIn(s)),
        )
      : s.ledger,
    pending: s.pending.filter(p => !covered.has(pendingKey(p))),
    turn: cutOff && isCutOffTurnRead ? { ...s.turn, cutOff: { ...cutOff, isRead: true } } : s.turn,
    presence: {
      ...s.presence,
      ledgerState: answer ? 'current' : 'failed',
      hasDroppedReply: answer ? false : s.presence.hasDroppedReply,
      failedAttempts: answer ? 0 : s.presence.failedAttempts + 1,
      isConversationUnreadable: false,
      turnsApplied: Math.max(s.presence.turnsApplied, begun.presence.turnsStarted),
    },
  })
}
