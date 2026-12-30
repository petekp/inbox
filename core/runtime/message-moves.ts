// The moves of a message after its Cancel time, one function each. docs/looks/owners-message-states.md lists the states
// and every path that makes a move. A move names its message by delivery id. Only `withTextArrived` goes by text.

import type { Closed, HeldSend, LastAction, Ledger, Press, Session } from '../../types'
import { withEachPress } from '../domain/kept-presses'
import { closeItem } from '../domain/ledger-close'
import { isRowOpen, reopenAnswersLostIn, reopenAnswersSentIn, reopenOnLoss } from '../domain/ledger-reopen'
import { allOkArrivedAt, sendingIds } from '../domain/point-sends'
import { isPrRowId } from '../domain/presses'
import { withPointsSettled } from '../view/pressed-points'
import {
  reopenRefusedDone,
  sendsWithId,
  withAcceptedSend,
  withArrival,
  withDeliveries,
  withFailure,
  withUnconfirmed,
} from '../view/press-reducer'
import { withRefusedSend } from './remote-command-state'

type Moving = Pick<Session, 'ledger' | 'lastActions' | 'sent' | 'told'>
type Arriving = Moving & Pick<Session, 'presence'>
type Sent = Session['sent'][number]

/**
 * The press that sent a message that arrived, or null for a message no row press sent, and the delivery id the message
 * went out with, if it had one.
 */
export type SentBy = { press: Press | null; deliveryId?: string | null }

type Answering = Pick<Moving, 'ledger' | 'lastActions' | 'sent'>

/**
 * Whether `last` is a lost answer that settles open question `row` once it arrives. One that made each of its points OK
 * settles it only while each still is.
 */
function isLostAnswer(s: Answering, row: string, last: LastAction): boolean {
  if (last.delivery?.state !== 'unconfirmed') return false
  if (last.action === 'answer') return true
  const item = s.ledger.items.find(i => i.id === row)
  const arrived: LastAction = { ...last, delivery: { state: 'arrived' } }

  return item !== undefined && allOkArrivedAt(item, arrived, sendingIds(s.sent)) !== null
}

/** The ledger of `s` with each question that a lost answer had opened closed with it, for the answers `isPicked` picks. */
function answeredAgain(s: Answering, isPicked: (a: LastAction) => boolean): Ledger {
  return Object.entries(s.lastActions).reduce(
    (l, [row, a]) =>
      isPicked(a) && isLostAnswer(s, row, a)
        ? closeItem(l, row, { how: 'answered', outcome: a.reply ?? a.text }, a.at)
        : l,
    s.ledger,
  )
}

/** The rows whose presses sent message `id`. */
const rowsOf = (s: Answering, id: string): string[] => sendsWithId(s.lastActions, id).map(({ row }) => row)

const isMessage =
  (id: string) =>
  ({ delivery }: LastAction): boolean =>
    delivery !== undefined && 'id' in delivery && delivery.id === id

/** The host took message `id`, as `text`, and the agent has yet to read it. */
export function withMessageQueued<S extends Moving>(s: S, id: string, text: string): S {
  const lastActions = sendsWithId(s.lastActions, id).reduce(
    (actions, { row, at }) => withAcceptedSend(actions, [row], at, text, id),
    s.lastActions,
  )

  return { ...s, ledger: answeredAgain(s, isMessage(id)), lastActions }
}

/** The turn that reads a message: one the host has yet to count, or the latest it counted. */
type ReadIn = 'next-turn' | 'counted-turn'

/**
 * The presses that sent message `id` wait for the turn that reads it. A turn that ended while the message was queued
 * answered another one, so it no longer counts as the end of these. Once the turn that read the message is over, its
 * number is not known, and the presses keep theirs.
 */
function waitingForTurn<S extends Arriving>(s: S, id: string, readIn: ReadIn): S['lastActions'] {
  const { turnsStarted: counted, isTurnRunning } = s.presence
  if (readIn === 'counted-turn' && !isTurnRunning) return s.lastActions
  const turnsStarted = readIn === 'next-turn' ? counted : counted - 1
  const waiting = (press: LastAction): LastAction => {
    if (press.turnsStarted === undefined || !isMessage(id)(press)) return press
    const { repliedAt: _otherTurn, isTurnCutOff: _otherCutOff, ...unanswered } = press

    return { ...unanswered, turnsStarted }
  }

  return Object.fromEntries(Object.entries(s.lastActions).map(([row, last]) => [row, withEachPress(last, waiting)]))
}

/** The agent got message `id`, in the turn `readIn` says. */
export function withMessageArrived<S extends Arriving>(s: S, id: string, readIn: ReadIn = 'counted-turn'): S {
  const lastActions = withArrival(waitingForTurn(s, id, readIn), '', undefined, id)
  const arrived = { ...s, ledger: answeredAgain(s, isMessage(id)), lastActions }

  return withPointsSettled(arrived, rowsOf(s, id))
}

/**
 * The agent read message `id` beside a newer typed one. The next prompt does not list its answers as closed since, which
 * would put an older "Yes" after the person's "stop".
 */
export function withMessageReadBeside<S extends Arriving>(s: S, id: string): S {
  const arrived = withMessageArrived(s, id)
  const isGiven = (c: Closed) => c.how === 'answered' && c.answerMessage?.id === id
  const given = arrived.ledger.closed.filter(isGiven).map(c => c.id)

  return { ...arrived, told: { ...arrived.told, closed: [...new Set([...arrived.told.closed, ...given])] } }
}

type Lost = { row: string; at: number }

/** `s` with each question open again that a send of `lost` or a message of `ids` answered, unless the person closed it since. */
function questionsReopened<S extends Moving>(s: S, lost: readonly Lost[], ids: readonly string[]): S {
  const isAnswered = (row: string) => s.ledger.closed.some(c => c.id === row && c.how === 'answered')
  const rows = lost.filter(({ row }) => isAnswered(row))
  const reopened = ids.reduce(
    reopenAnswersLostIn,
    rows.reduce((l, { row, at }) => reopenOnLoss(l, row, at), s.ledger),
  )
  const { ledger } = withPointsSettled(
    { ...s, ledger: reopened },
    lost.map(({ row }) => row),
  )

  return { ...s, ledger, told: { ...s.told, closed: s.told.closed.filter(id => !isRowOpen(ledger, id)) } }
}

/** The queued messages `isLost` picks may never be read: each reads not confirmed, and the question it answered opens. */
export function withRowsNotConfirmed<S extends Moving>(s: S, isLost: (row: string, a: LastAction) => boolean): S {
  const lost: (Lost & { id: string | undefined })[] = []
  const lastActions = Object.fromEntries(
    Object.entries(s.lastActions).map(([row, a]) => [
      row,
      withDeliveries(a, ({ at, delivery }) => {
        if (delivery.state !== 'queued' || !isLost(row, { ...a, at, delivery })) return delivery
        lost.push({ row, at, id: delivery.id })

        return { ...delivery, state: 'unconfirmed' }
      }),
    ]),
  )
  if (lost.length === 0) return s
  const ids = lost.flatMap(({ id }) => id ?? [])
  const isRecordLost = (x: Sent) => x.phase !== 'attempting' && x.deliveryId !== null && ids.includes(x.deliveryId)
  const sent = s.sent.map(x => (isRecordLost(x) ? { ...x, phase: 'uncertain' as const } : x))

  return questionsReopened({ ...s, lastActions, sent }, lost, ids)
}

/** The send of message `id` ended, or its host quit, and nothing says whether the agent got it. */
export function withMessageNotConfirmed<S extends Moving>(s: S, id: string): S {
  const marked = withRowsNotConfirmed(s, (_row, { delivery }) => delivery?.state === 'queued' && delivery.id === id)

  // A host that sends at once saves its running send as unconfirmed already, so no row changed above.
  return questionsReopened(marked, sendsWithId(marked.lastActions, id), [id])
}

/**
 * The agent's queue is gone, so every message in it may never be read, except the ones `isStillAsked` names, whose host
 * has yet to say what became of them.
 */
export function withQueueNotConfirmed<S extends Moving>(s: S, isStillAsked: (id: string) => boolean = () => false): S {
  const isAsked = (id: string | null | undefined) => typeof id === 'string' && isStillAsked(id)
  const marked = withRowsNotConfirmed(
    s,
    (_row, { delivery }) => !(delivery?.state === 'queued' && isAsked(delivery.id)),
  )
  const isQueued = (x: Sent) => x.phase === 'accepted' && !isAsked(x.deliveryId)

  return { ...marked, sent: marked.sent.map(x => (isQueued(x) ? { ...x, phase: 'uncertain' as const } : x)) }
}

/** Message `id` never reached the agent, for `reason`. Its record goes, and what it closed opens again. */
export function withMessageNotSent<S extends Moving>(s: S, id: string, reason: string): S {
  const refused = sendsWithId(s.lastActions, id).reduce(
    (failed, { row, at }) => withRefusedSend(failed, { id: row, at }, reason, id),
    s,
  )
  const lastActions = refused.ledger.closed
    .filter(c => c.doneNotification?.id === id)
    .reduce((actions, c) => withFailure(actions, [c.id], c.at, reason, id), refused.lastActions)

  const ledger = reopenAnswersSentIn(reopenRefusedDone(refused.ledger, id), id)
  const next = { ...refused, lastActions, ledger, sent: s.sent.filter(x => x.deliveryId !== id) }

  return withPointsSettled(next, rowsOf(s, id))
}

/** `last` as Cancel can put it back now: null once its own message left `s`, since nothing then says how that went. */
function asItStands(s: Moving, last: LastAction): LastAction | null {
  const { delivery } = last
  if (delivery?.state !== 'queued' && delivery?.state !== 'unconfirmed') return last
  const record = s.sent.find(x => x.deliveryId === delivery.id)
  if (!record) return null

  return record.phase === 'uncertain' ? { ...last, delivery: { ...delivery, state: 'unconfirmed' } } : last
}

/**
 * The agent never read message `id`, and the person stopped it. Each row that still shows the message waits for the
 * next one the person types, as it waited for Cancel before. `held` gives those rows when the message's record lacks
 * them or its text has changed. What cannot wait reads Not sent for `reason`.
 */
export function withMessageWaiting<S extends Moving>(s: S, id: string, reason: string, held?: readonly HeldSend[]): S {
  const record = s.sent.find(x => x.deliveryId === id)
  const rows = (held ?? record?.held ?? []).filter(({ row }) => {
    const last = s.lastActions[row]

    return last !== undefined && isMessage(id)(last)
  })
  const waiting = rows.flatMap(({ row, delivery: { previous, ...delivery } }) => {
    const last = s.lastActions[row]
    const putBack = previous && asItStands(s, previous)

    return last
      ? [[row, { ...last, delivery: { ...delivery, waitsForMessage: true, ...(putBack && { previous: putBack }) } }]]
      : []
  })
  const isWaiting = new Set(rows.map(({ row }) => row))
  const ledger = answeredAgain(s, isMessage(id))
  const closed = ledger.closed.map(c => {
    if (!isWaiting.has(c.id) || c.answerMessage?.id !== id) return c
    const { answerMessage: _sent, ...unsent } = c

    return unsent
  })
  const moved = {
    ...s,
    ledger: { ...ledger, closed },
    lastActions: { ...s.lastActions, ...Object.fromEntries(waiting) },
  }

  return withMessageNotSent(moved, id, reason)
}

/**
 * The next message the person typed names each answer nothing says arrived, so its question closes with that answer. The
 * host lists the rows `lost` beside that message as closed since the agent last read the inbox.
 */
export function withLostAnswersTold<S extends Answering>(s: S): { state: S; lost: string[] } {
  const told = Object.entries(s.lastActions).filter(([row, a]) => isLostAnswer(s, row, a) && isRowOpen(s.ledger, row))
  if (told.length === 0) return { state: s, lost: [] }
  const rows = new Set(told.map(([, a]) => a))
  const arrived = told.map(([row, a]) => [row, { ...a, delivery: { state: 'arrived' as const } }])
  const state = {
    ...s,
    ledger: answeredAgain(s, a => rows.has(a)),
    lastActions: { ...s.lastActions, ...Object.fromEntries(arrived) },
  }

  return { state, lost: told.map(([row]) => row) }
}

/** An early build saved a message with no id, so nothing says which of the rows with its text sent it. */
function withOldArrived<S extends Moving>(s: S, x: Sent): S {
  if (x.deliveryId !== null || x.row === null) return s
  const isOld = ({ delivery }: LastAction) => delivery?.state === 'queued' && delivery.id === undefined
  const old = Object.fromEntries(Object.entries(s.lastActions).filter(([, last]) => isOld(last)))

  return { ...s, lastActions: { ...s.lastActions, ...withUnconfirmed(old, x.text) } }
}

/**
 * The agent got a message that reads `text`, and the host shows no id. It settles the oldest message with that text.
 * When that one read not confirmed, this settles both it and a later one that asks for the same: one on its row, or one
 * on another row of its PR, as Address all sends the text of Address when one comment is left.
 * `sentBy` names the newest message settled, or is null when none has the text.
 */
export function withTextArrived<S extends Arriving>(
  s: S,
  text: string,
  readIn: ReadIn = 'counted-turn',
): { state: S; sentBy: SentBy | null } {
  const same = s.sent.filter(x => x.text.trim() === text.trim()).toSorted((a, b) => a.at - b.at)
  const [oldest, ...later] = same
  if (!oldest) return { state: s, sentBy: null }
  const isOnPr = (x: Sent) => x.row !== null && isPrRowId(x.row)
  const isTriedAgain = (x: Sent) =>
    oldest.phase === 'uncertain' && oldest.row !== null && (x.row === oldest.row || (isOnPr(oldest) && isOnPr(x)))
  const settled = [oldest, ...later.filter(isTriedAgain)]
  const newest = settled.at(-1) ?? oldest
  const ids = settled.flatMap(x => x.deliveryId ?? [])

  return {
    state: {
      ...ids.reduce((acc, id) => withMessageArrived(acc, id, readIn), withOldArrived(s, oldest)),
      sent: s.sent.filter(x => !settled.includes(x)),
    },
    sentBy: { press: newest.press, deliveryId: newest.deliveryId },
  }
}
