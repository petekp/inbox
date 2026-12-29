// The moves of a message after its Cancel time, one function each. docs/looks/owners-message-states.md lists the states
// and every path that makes a move. A move names its message by delivery id. Only `withTextArrived` goes by text.

import type { LastAction, Ledger, Press, Session } from '../../types'
import { closeItem } from '../domain/ledger-close'
import { isRowOpen, reopenAnswersSentIn, reopenOnFailure } from '../domain/ledger-reopen'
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
type Sent = Session['sent'][number]

/**
 * The press that sent a message that arrived, or null for a message no row press sent, and the delivery id the message
 * went out with, if it had one.
 */
export type SentBy = { press: Press | null; deliveryId?: string | null }

/** The ledger of `s` with each question closed whose answer went in message `id`, when a lost message had opened it. */
function answeredAgain(s: Moving, id: string): Ledger {
  const isLost = ({ action, delivery }: LastAction) =>
    action === 'answer' && delivery?.state === 'unconfirmed' && delivery.id === id

  return Object.entries(s.lastActions).reduce(
    (l, [row, last]) => (isLost(last) ? closeItem(l, row, { how: 'answered', outcome: last.text }, last.at) : l),
    s.ledger,
  )
}

/** The host took message `id`, as `text`, and the agent has yet to read it. */
export function withMessageQueued<S extends Moving>(s: S, id: string, text: string): S {
  const lastActions = sendsWithId(s.lastActions, id).reduce(
    (actions, { row, at }) => withAcceptedSend(actions, [row], at, text, id),
    s.lastActions,
  )

  return { ...s, ledger: answeredAgain(s, id), lastActions }
}

/** The agent got message `id`. */
export function withMessageArrived<S extends Moving>(s: S, id: string): S {
  return { ...s, ledger: answeredAgain(s, id), lastActions: withArrival(s.lastActions, '', undefined, id) }
}

type Lost = { row: string; at: number }

/** `s` with each question open again that a send of `lost` or a message of `ids` answered, unless the person closed it since. */
function questionsReopened<S extends Moving>(s: S, lost: readonly Lost[], ids: readonly string[]): S {
  const isAnswered = (row: string) => s.ledger.closed.some(c => c.id === row && c.how === 'answered')
  const rows = lost.filter(({ row }) => isAnswered(row))
  const ledger = ids.reduce(
    reopenAnswersSentIn,
    rows.reduce((l, { row, at }) => reopenOnFailure(l, row, at), s.ledger),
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

/** The agent's queue is gone, so every message in it may never be read. */
export function withQueueNotConfirmed<S extends Moving>(s: S): S {
  const marked = withRowsNotConfirmed(s, () => true)
  const isQueued = (x: Sent) => x.phase === 'accepted'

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

  return {
    ...refused,
    lastActions,
    ledger: reopenAnswersSentIn(reopenRefusedDone(refused.ledger, id), id),
    sent: s.sent.filter(x => x.deliveryId !== id),
  }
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
 * When that one read not confirmed, a later one on its row is the same press tried again, so this settles both.
 * `sentBy` names the newest message settled, or is null when none has the text.
 */
export function withTextArrived<S extends Moving>(s: S, text: string): { state: S; sentBy: SentBy | null } {
  const same = s.sent.filter(x => x.text.trim() === text.trim()).toSorted((a, b) => a.at - b.at)
  const [oldest, ...later] = same
  if (!oldest) return { state: s, sentBy: null }
  const isTriedAgain = (x: Sent) => oldest.phase === 'uncertain' && oldest.row !== null && x.row === oldest.row
  const settled = [oldest, ...later.filter(isTriedAgain)]
  const newest = settled.at(-1) ?? oldest
  const ids = settled.flatMap(x => x.deliveryId ?? [])

  return {
    state: {
      ...ids.reduce(withMessageArrived, withOldArrived(s, oldest)),
      sent: s.sent.filter(x => !settled.includes(x)),
    },
    sentBy: { press: newest.press, deliveryId: newest.deliveryId },
  }
}
