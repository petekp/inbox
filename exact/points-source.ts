import { emptySession } from '../core/view/session-files'
import type { Closed, Delivery, Item, LastAction, Session } from '../types'
import type { OtherMachine } from '../core/domain/other-machine'

/** What the points page reads of one session, as the helper sends it to a client. */
export type PointsSource = Pick<Session, 'presence' | 'sent' | 'lastActions'> & {
  items: Item[]
  closed: Closed[]
  otherMachine: OtherMachine | null
}

const withoutMessage = (delivery: Delivery): Delivery =>
  'message' in delivery
    ? {
        ...delivery,
        message: '',
        ...('previous' in delivery && delivery.previous ? { previous: withoutMessages(delivery.previous) } : {}),
      }
    : delivery

/** `last` without the text of its messages, which the page never shows. */
function withoutMessages(last: LastAction): LastAction {
  const { earlierPresses: _earlier, explanation: _explanation, ...kept } = last

  return {
    ...kept,
    ...(last.delivery ? { delivery: withoutMessage(last.delivery) } : {}),
    ...(last.earlierSends
      ? { earlierSends: last.earlierSends.map(send => ({ ...send, delivery: withoutMessage(send.delivery) })) }
      : {}),
  }
}

const hasSentPoints = (last: LastAction | undefined) => last?.points !== undefined || last?.earlierSends !== undefined

/**
 * What the points page reads of session `s`, or null when no question there has points, answers to them or, in
 * `drafted`, answers that a client has not sent. It has each open question, since one that the agent asks again without
 * points turns its comments into a reply.
 */
export function pointsSourceOf(
  s: Session,
  otherMachine: OtherMachine | null,
  drafted: readonly string[],
): PointsSource | null {
  const questions = s.ledger.items.filter(item => item.kind === 'question')
  const closed = s.ledger.closed.filter(({ id, item }) => item?.points !== undefined && hasSentPoints(s.lastActions[id]))
  const hasPoints = questions.some(
    item => item.points !== undefined || hasSentPoints(s.lastActions[item.id]) || drafted.includes(item.id),
  )
  if (!hasPoints && closed.length === 0) return null
  const ids = new Set([...questions, ...closed].map(({ id }) => id))

  return {
    items: questions,
    closed,
    otherMachine,
    presence: s.presence,
    sent: s.sent.filter(({ row }) => row !== null && ids.has(row)).map(({ held: _held, ...send }) => ({ ...send, text: '' })),
    lastActions: Object.fromEntries(
      Object.entries(s.lastActions).flatMap(([id, last]) => (ids.has(id) ? [[id, withoutMessages(last)] as const] : [])),
    ),
  }
}

/** The session that `source` is a part of, with nothing else in it. */
export function sessionOf({ items, closed, presence, sent, lastActions }: PointsSource): Session {
  const base = emptySession()

  return { ...base, presence, sent, lastActions, ledger: { ...base.ledger, items, closed } }
}
