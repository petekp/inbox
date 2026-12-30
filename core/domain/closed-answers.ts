// Which answer to a closed row the agent and the inbox model may read. A reply typed on a row after it closed takes the
// place of the answer it closed with.

import type { Closed, LastAction, Ledger, Session } from '../../types'
import { isSendLost, isUnconfirmedSendRunning } from './last-actions'
import { withoutOfferRows } from './milestone-offer'
import { isReplyAction } from './presses'

type LastActions = Readonly<Record<string, LastAction>>
type Sends = Pick<Session, 'lastActions' | 'sent'>

/**
 * Why the agent does not have the person's newest answer: it is held for Cancel or queued, it was refused, or nothing
 * says whether it arrived.
 */
type Unsent = 'coming' | 'refused' | 'unconfirmed'

/**
 * `unsent` holds, by row id, the closes whose newest answer is not known to have reached the agent. `replies` holds, by
 * row id, the reply that reached the agent after the row closed.
 */
export type ClosedAnswers = { unsent: ReadonlyMap<string, Unsent>; replies: ReadonlyMap<string, string> }

export const NO_CLOSED_ANSWERS: ClosedAnswers = { unsent: new Map(), replies: new Map() }

/** The row's last press, when it is a reply newer than the outcome of `c`. */
function laterReply(c: Closed, lastActions: LastActions): LastAction | null {
  const last = lastActions[c.id]
  if (!last || !isReplyAction(last.action)) return null
  const isLater = last.at > c.at || (c.replyOnItsWayAt !== undefined && last.at >= c.replyOnItsWayAt)

  return isLater ? last : null
}

/** Whether the person's reply on the row after `c` closed it was refused, or may be lost. */
export function isReplyLostSince(c: Closed, { lastActions, sent }: Sends): boolean {
  const reply = laterReply(c, lastActions)

  return reply !== null && isSendLost(reply, sent)
}

/**
 * Whether the person replied on the row after `c` closed it, so its outcome is no longer their latest word. A reply that
 * was refused or may be lost does not count, since the agent then has only the outcome.
 */
export const isRepliedSince = (c: Closed, sends: Sends): boolean =>
  laterReply(c, sends.lastActions) !== null && !isReplyLostSince(c, sends)

const hasArrived = (last: LastAction): boolean => last.delivery === undefined || last.delivery.state === 'arrived'

/** The words of the reply that reached the agent after `c` closed, or null when none did. */
function arrivedReply(c: Closed, lastActions: LastActions): string | null {
  const reply = laterReply(c, lastActions)

  return reply && hasArrived(reply) ? (reply.reply ?? null) : null
}

/** Whether a reply newer than the outcome of `c` is not known to have reached the agent. */
const isReplyMissing = (c: Closed, lastActions: LastActions): boolean =>
  laterReply(c, lastActions) !== null && arrivedReply(c, lastActions) === null

/**
 * The ids of the closes whose newest answer the person gave in the inbox and the agent does not have: the answer the
 * row closed with is still held for Cancel, queued or was refused, or a later reply on the row is not known to have
 * arrived. Nothing the agent reads names an answer for these rows, so the agent reads each answer first as the person's
 * own words, which Claude Code's auto mode accepts as their approval and a plugin's note is not. An answer the person
 * has since changed could read as an approval they took back.
 */
export function unsentAnswers(closed: readonly Closed[], lastActions: LastActions): ReadonlySet<string> {
  const isUnsent = (c: Closed) => {
    const last = lastActions[c.id]
    const state = last?.at === c.at ? last.delivery?.state : undefined
    const isOwnUnsent = c.how === 'answered' && (state === 'held' || state === 'queued' || state === 'failed')

    return isOwnUnsent || isReplyMissing(c, lastActions)
  }

  return new Set(closed.filter(isUnsent).map(c => c.id))
}

export function closedAnswers(closed: readonly Closed[], lastActions: LastActions): ClosedAnswers {
  const replies = closed.flatMap((c): [string, string][] => {
    const reply = arrivedReply(c, lastActions)
    return reply === null ? [] : [[c.id, reply]]
  })

  const whyUnsent = (id: string): Unsent => {
    const state = lastActions[id]?.delivery?.state
    if (state === 'held' || state === 'queued') return 'coming'
    return state === 'failed' ? 'refused' : 'unconfirmed'
  }
  const unsent = [...unsentAnswers(closed, lastActions)].map((id): [string, Unsent] => [id, whyUnsent(id)])

  return { unsent: new Map(unsent), replies: new Map(replies) }
}

/**
 * The ids of `unsentAnswers`, and of the answers whose send is still running, which the shared question history and a
 * fork leave out. A host that sends at once marks an answer unconfirmed while its send runs.
 */
export function answersInFlight(closed: readonly Closed[], sends: Sends): ReadonlySet<string> {
  const unsent = unsentAnswers(closed, sends.lastActions)
  const isSending = (c: Closed) => {
    const last = sends.lastActions[c.id]
    return c.how === 'answered' && last?.at === c.at && isUnconfirmedSendRunning(last, sends.sent)
  }

  return new Set([...unsent, ...closed.filter(isSending).map(c => c.id)])
}

/** `ledger` with each closed row's outcome replaced by the reply that reached the agent after it closed. */
export function withArrivedReplies(ledger: Ledger, lastActions: LastActions): Ledger {
  const closed = ledger.closed.map((c): Closed => {
    const reply = arrivedReply(c, lastActions)
    if (reply === null) return c
    const { replyOnItsWayAt: _replyOnItsWayAt, closedBy: _closedBy, ...rest } = c

    return { ...rest, how: 'answered', outcome: reply, at: lastActions[c.id]?.at ?? c.at }
  })

  return closed.every((c, i) => c === ledger.closed[i]) ? ledger : { ...ledger, closed }
}

/** The ledger as the agent and the inbox model read it: `withArrivedReplies`, without the row the inbox made itself. */
export const ledgerTold = (ledger: Ledger, lastActions: LastActions): Ledger =>
  withoutOfferRows(withArrivedReplies(ledger, lastActions))

/** The ledger the inbox model reads: `ledgerTold`, without the closed rows whose later reply has not arrived. */
export function ledgerRead({ ledger, lastActions }: Pick<Session, 'ledger' | 'lastActions'>): Ledger {
  const read = ledgerTold(ledger, lastActions)
  const closed = read.closed.filter(c => !isReplyMissing(c, lastActions))

  return closed.length === read.closed.length ? read : { ...read, closed }
}

/**
 * When the person pressed the first reply of row action `last` that is still on its way, or null when none is. The
 * press Cancel would put back counts too.
 */
function replyOnItsWayAt(last: LastAction | undefined, sent: Session['sent']): number | null {
  if (!last) return null
  const putBack = last.delivery?.state === 'held' ? last.delivery.previous : undefined
  const isOnItsWay = ({ action, delivery }: LastAction, isRunning: boolean) =>
    isReplyAction(action) && (delivery?.state === 'held' || delivery?.state === 'queued' || isRunning)
  const times = [last, ...(putBack ? [putBack] : [])]
    .filter(a => isOnItsWay(a, isUnconfirmedSendRunning(a, sent)))
    .map(a => a.at)

  return times.length > 0 ? Math.min(...times) : null
}

/**
 * `ledger` with the time of the reply still on its way on each row that closed since `before`, since that reply is
 * newer than the outcome.
 */
export function withRepliesOnTheirWay(before: Pick<Session, 'ledger'> & Sends, ledger: Ledger): Ledger {
  const known = new Set(before.ledger.closed)
  const closed = ledger.closed.map((c): Closed => {
    const at = known.has(c) ? null : replyOnItsWayAt(before.lastActions[c.id], before.sent)
    return at === null ? c : { ...c, replyOnItsWayAt: at }
  })

  return closed.every((c, i) => c === ledger.closed[i]) ? ledger : { ...ledger, closed }
}
