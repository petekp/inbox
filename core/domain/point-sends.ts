// The sends of answers to a question's points that a row's last action keeps, and which answers did not reach the agent.

import type { Item, LastAction, Ledger, PointAnswer, PointSend, Session } from '../../types'
import { sameText } from './ask-words'
import { answerKey, hasUnansweredPoint, withoutSends } from './point-answers'

/**
 * The latest answer sent to each point, by the point's name, with when it was sent. A `lost` one did not reach the
 * agent, or nothing says it did. A `pending` one is on its way.
 */
export type LatestAnswers = Record<string, { at: number; answer: PointAnswer; went: 'arrived' | 'lost' | 'pending' }>

/** Each send `last` knows of, its own included, oldest first. */
const sendsOf = (last: LastAction | undefined): PointSend[] => [
  ...(last?.earlierSends ?? []),
  ...(last?.points
    ? [{ at: last.at, points: last.points, delivery: last.delivery ?? { state: 'arrived' as const } }]
    : []),
]

const hasArrived = (s: PointSend) => s.delivery.state === 'arrived'

const answers = (s: PointSend, name: string) => answerKey(s.points, name) !== undefined

/** Whether `last` is a reply that takes the place of the earlier sends, and nothing says it did not go through. */
export function hasReplacedSends(last: LastAction | undefined): boolean {
  const state = last?.delivery?.state

  return last?.replacesSends === true && state !== 'failed' && state !== 'unconfirmed'
}

/**
 * The sends a later press on the row keeps from `last`: each that has not arrived, unless later ones that did answered
 * all its points, and each that arrived while one it answered over is kept.
 */
export function sendsToKeep(last: LastAction | undefined): PointSend[] {
  if (hasReplacedSends(last) && last?.delivery?.state !== 'held') return []
  const sends = sendsOf(last).filter(s => s.delivery.state !== 'held')
  const isAnsweredOver = (s: PointSend, i: number) =>
    Object.keys(s.points).every(name => sends.slice(i + 1).some(later => hasArrived(later) && answers(later, name)))
  const isMissing = (s: PointSend, i: number) => !hasArrived(s) && !isAnsweredOver(s, i)
  const answersOver = (s: PointSend, i: number) =>
    sends.slice(0, i).some((o, j) => isMissing(o, j) && Object.keys(o.points).some(name => answers(s, name)))

  return sends.filter((s, i) => isMissing(s, i) || (hasArrived(s) && answersOver(s, i)))
}

/** The deliveries in `sent` that are under way. */
export const sendingIds = (sent: Session['sent']): string[] =>
  sent.flatMap(x => (x.phase === 'attempting' && x.deliveryId !== null ? [x.deliveryId] : []))

/** Whether the message of `s` was refused, or ended with nothing that says it arrived. `sending` are the ids under way. */
function isLost({ delivery }: PointSend, sending: readonly string[]): boolean {
  if (delivery.state === 'failed') return true

  return delivery.state === 'unconfirmed' && !(delivery.id !== undefined && sending.includes(delivery.id))
}

/** The latest answer sent to each point, by name, as row action `last` knows them. `sending` are the deliveries under way. */
export function latestAnswers(last: LastAction | undefined, sending: readonly string[]): LatestAnswers {
  const latest: LatestAnswers = {}
  for (const send of sendsOf(last).reverse())
    for (const [name, answer] of Object.entries(send.points)) {
      if (Object.keys(latest).some(known => sameText(known, name))) continue
      latest[name] = {
        at: send.at,
        answer,
        went: hasArrived(send) ? 'arrived' : isLost(send, sending) ? 'lost' : 'pending',
      }
    }

  return latest
}

/** `item` with only the answers that count as sent: those in a lost message do not. */
export function itemWithSent(item: Item, last: LastAction | undefined, sending: readonly string[]): Item {
  const lost = new Set(sendsOf(last).flatMap(s => (isLost(s, sending) ? [s.at] : [])))

  return item.points && lost.size > 0 ? { ...item, points: withoutSends(item.points, lost) } : item
}

/** `item` with only the answers whose message arrived. */
function withArrivedAnswers(item: Item, last: LastAction | undefined): Item {
  const open = openSends(last)

  return item.points && open.size > 0 ? { ...item, points: withoutSends(item.points, open) } : item
}

/** `ledger` with only the answers to points whose message arrived, as the agent may read them. */
export const withArrivedPoints = (ledger: Ledger, lastActions: Session['lastActions']): Ledger => ({
  ...ledger,
  items: ledger.items.map(i => withArrivedAnswers(i, lastActions[i.id])),
})

/** Whether a point of a question in `s` has no answer that counts as sent, or the latest answer sent to one is lost. */
export const isAskingIn =
  (s: Pick<Session, 'lastActions' | 'sent'>) =>
  (item: Item): boolean => {
    const last = s.lastActions[item.id]
    const sending = sendingIds(s.sent)
    const latest = Object.entries(latestAnswers(last, sending))
    const isLatestLost = (name: string) => latest.some(([n, { went }]) => went === 'lost' && sameText(n, name))

    return hasUnansweredPoint(itemWithSent(item, last, sending)) || (item.points ?? []).some(p => isLatestLost(p.name))
  }

/** When each send that has not arrived went. */
export const openSends = (last: LastAction | undefined): ReadonlySet<number> =>
  new Set(sendsOf(last).flatMap(s => (hasArrived(s) ? [] : [s.at])))
