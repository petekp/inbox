// The sends of answers to a question's points that a row's last action keeps, and which answers did not reach the agent.

import type { Item, LastAction, Ledger, Point, PointAnswer, PointSend, SentPointAnswer, Session } from '../../types'
import { sameText } from './ask-words'
import { answerKey, hasUnansweredPoint, isAllOk, isSameAnswer, withoutSends } from './point-answers'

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

/** Whether a message was refused, or ended with nothing that says it arrived. `sending` are the ids under way. */
function isLost(delivery: PointSend['delivery'], sending: readonly string[]): boolean {
  if (delivery.state === 'failed') return true

  return delivery.state === 'unconfirmed' && !(delivery.id !== undefined && sending.includes(delivery.id))
}

/** Whether reply `last` carries the comment on the point called `name` in place of its own message, and is not lost. */
const isReplacedBy = (last: LastAction | undefined, name: string, sending: readonly string[]): boolean =>
  (last?.replaces ?? []).some(n => sameText(n, name)) && !(last?.delivery && isLost(last.delivery, sending))

/** `s` without the answers `isOut` names, or none when that leaves nothing. */
function sendWithout(s: PointSend, isOut: (name: string) => boolean): PointSend[] {
  const left = Object.entries(s.points).filter(([name]) => !isOut(name))
  if (left.length === Object.keys(s.points).length) return [s]

  return left.length > 0 ? [{ ...s, points: Object.fromEntries(left) }] : []
}

/**
 * The sends a later press on the row keeps from `last`: each that has not arrived, unless later ones that did answered
 * all its points, and each that arrived while one it answered over is kept. A comment that a sent reply carries goes.
 */
export function sendsToKeep(last: LastAction | undefined, sending: readonly string[] = []): PointSend[] {
  const isReplaced = (name: string) => last?.delivery?.state !== 'held' && isReplacedBy(last, name, sending)
  const sends = sendsOf(last)
    .filter(s => s.delivery.state !== 'held')
    .flatMap(s => sendWithout(s, isReplaced))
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

/** How answer `name` of `send` went, or how the reply in `last` that carries it did. */
function wentOf(send: PointSend, name: string, last: LastAction | undefined, sending: readonly string[]) {
  if (hasArrived(send)) return 'arrived'
  if (isReplacedBy(last, name, sending))
    return (last?.delivery?.state ?? 'arrived') === 'arrived' ? 'arrived' : 'pending'

  return isLost(send.delivery, sending) ? 'lost' : 'pending'
}

/** The latest answer sent to each point, by name, as row action `last` knows them. `sending` are the deliveries under way. */
export function latestAnswers(last: LastAction | undefined, sending: readonly string[]): LatestAnswers {
  const latest: LatestAnswers = {}
  for (const send of sendsOf(last).reverse())
    for (const [name, answer] of Object.entries(send.points)) {
      if (Object.keys(latest).some(known => sameText(known, name))) continue
      latest[name] = { at: send.at, answer, went: wentOf(send, name, last, sending) }
    }

  return latest
}

/** Whether `text` stands in `words` on lines of its own. */
function hasOwnLines(words: string, text: string): boolean {
  const lines = (s: string) =>
    `\n${s
      .split('\n')
      .map(line => line.trim())
      .join('\n')}\n`

  return lines(words).includes(lines(text))
}

/** The points whose lost comments a reply of `words` carries, each after its point's name or on lines of its own. */
export const commentsCarried = (words: string, last: LastAction | undefined, sending: readonly string[]): string[] =>
  Object.entries(latestAnswers(last, sending)).flatMap(
    ([
      name,
      {
        went,
        answer: { comment },
      },
    ]) =>
      went === 'lost' && comment !== null && (words.includes(`${name}:`) || hasOwnLines(words, comment)) ? [name] : [],
  )

/** `item` with only the answers that count as sent: those in a lost message do not. */
export function itemWithSent(item: Item, last: LastAction | undefined, sending: readonly string[]): Item {
  const lost = new Set(sendsOf(last).flatMap(s => (isLost(s.delivery, sending) ? [s.at] : [])))

  return item.points && lost.size > 0 ? { ...item, points: withoutSends(item.points, lost) } : item
}

/** `item` with only the answers whose message arrived. */
function withArrivedAnswers(item: Item, last: LastAction | undefined): Item {
  const open = openSends(last)

  return item.points && open.size > 0 ? { ...item, points: withoutSends(item.points, open) } : item
}

/** `ledger` with only the answers to points whose message arrived. */
export const withArrivedPoints = (ledger: Ledger, lastActions: Session['lastActions']): Ledger => ({
  ...ledger,
  items: ledger.items.map(i => withArrivedAnswers(i, lastActions[i.id])),
})

/** `answer` and each one it took the place of, newest first. */
const answersTo = (answer: SentPointAnswer | undefined): SentPointAnswer[] =>
  answer === undefined ? [] : [answer, ...answersTo(answer.before)]

/**
 * Whether the agent got each of `answers` to question `item` from a message sent after `after`. A later message, as from
 * another device, can take the place of that one in `last`, while each point still has its answer.
 */
export function hasArrivedSince(
  item: Item | null,
  last: LastAction | undefined,
  answers: Readonly<Record<string, PointAnswer>>,
  after: number | null,
): boolean {
  const points = item === null ? [] : (withArrivedAnswers(item, last).points ?? [])
  const isGot = ([name, answer]: [string, PointAnswer]) =>
    answersTo(points.find(p => sameText(p.name, name))?.answer).some(
      (got, i) => isSameAnswer(got, answer) && (i === 0 || got.at > (after ?? -Infinity)),
    )
  const isNew = ({ answer }: Point) => answersTo(answer).some(({ at }) => at > (after ?? -Infinity))

  return points.some(isNew) && Object.entries(answers).every(isGot)
}

/** The latest answer sent to each point of `item` that the agent is not known to have, from that send or an earlier one. */
function answersNotArrived(item: Item, last: LastAction | undefined, sending: readonly string[]) {
  const points = withArrivedAnswers(item, last).points ?? []

  return Object.entries(latestAnswers(last, sending)).flatMap(([name, { answer, went }]) => {
    const point = points.find(p => sameText(p.name, name))
    const isWithAgent = went === 'arrived' || (point?.answer !== undefined && isSameAnswer(point.answer, answer))

    return point && !isWithAgent ? [{ name: point.name, went }] : []
  })
}

/**
 * `item` as the agent may read it: with only the answers whose message arrived, and `isAnswerComing` on each point whose
 * latest answer is on its way.
 */
function itemTold(item: Item, last: LastAction | undefined, sending: readonly string[]): Item {
  const read = withArrivedAnswers(item, last)
  const coming = answersNotArrived(item, last, sending).flatMap(({ name, went }) => (went === 'pending' ? [name] : []))
  if (!read.points || coming.length === 0) return read

  return { ...read, points: read.points.map(p => (coming.includes(p.name) ? { ...p, isAnswerComing: true } : p)) }
}

/** `ledger` with its questions as `itemTold` gives them. */
export const withPointsTold = (ledger: Ledger, s: Pick<Session, 'lastActions' | 'sent'>): Ledger => ({
  ...ledger,
  items: ledger.items.map(i => itemTold(i, s.lastActions[i.id], sendingIds(s.sent))),
})

/**
 * When the agent got the last OK of question `item`, once it has one for every point as it is now, or null before. Only
 * a press that made every point OK settles a question, so `last`, the row's last action, must be one.
 */
export function allOkArrivedAt(item: Item, last: LastAction | undefined, sending: readonly string[]): number | null {
  if (last?.action !== 'answer-points' || last.kind !== 'mark') return null
  const { points } = withArrivedAnswers(item, last)
  const isSettled = points !== undefined && isAllOk(points, {}) && answersNotArrived(item, last, sending).length === 0

  return isSettled ? Math.max(...points.map(p => p.answer?.at ?? 0)) : null
}

/**
 * Whether a point of a question in `s` has no answer that counts as sent, or the latest answer sent to one is lost and
 * the agent has no earlier one that says the same.
 */
export const isAskingIn =
  (s: Pick<Session, 'lastActions' | 'sent'>) =>
  (item: Item): boolean => {
    const last = s.lastActions[item.id]
    const sending = sendingIds(s.sent)
    const isAnyLost = answersNotArrived(item, last, sending).some(({ went }) => went === 'lost')

    return hasUnansweredPoint(itemWithSent(item, last, sending)) || isAnyLost
  }

/** When each send that has not arrived went. */
export const openSends = (last: LastAction | undefined): ReadonlySet<number> =>
  new Set(sendsOf(last).flatMap(s => (hasArrived(s) ? [] : [s.at])))
