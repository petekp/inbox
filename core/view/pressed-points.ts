import type { Item, LastAction, Ledger, Point } from '../../types'
import { closeItem } from '../domain/ledger-close'
import {
  ALL_GOOD_LABEL,
  answersLabel,
  givenAnswers,
  isAllOk,
  isOk,
  newAnswerCount,
  pointAsSeen,
  pointStates,
  withAnswersSent,
  withoutSends,
} from '../domain/point-answers'
import type { PointAnswers } from '../domain/point-answers'
import { allOkArrivedAt, itemWithSent, openSends } from '../domain/point-sends'
import { messages } from '../domain/press-messages'

/** `given` with an OK for each of `points` that has none yet, as a message that says "OK: all 7." gives them all. */
function withEveryOk(points: readonly Point[], given: PointAnswers): PointAnswers {
  const others = pointStates(points, given).filter(s => !isOk(s))

  return {
    ...given,
    ...Object.fromEntries(others.map(s => [s.point.name, { comment: null, on: pointAsSeen(s.point) }])),
  }
}

/**
 * `ledger` with question `id` closed once the agent has an OK for every point, whichever send carried each. `last` is the
 * row's last action. A question the person has since replied to in words waits on the agent instead.
 */
export function closedOnceAllOk(
  ledger: Ledger,
  id: string,
  last: LastAction | undefined,
  sending: readonly string[],
): Ledger {
  const item = ledger.items.find(i => i.id === id)
  const at = item && last?.action !== 'type' ? allOkArrivedAt(item, last, sending) : null

  return at === null ? ledger : closeItem(ledger, id, { how: 'answered', outcome: ALL_GOOD_LABEL }, at)
}

/**
 * What a press of `answers` to the points of question `item` does, or null when it says nothing new since the row's
 * `last` action. `sending` are the deliveries under way. Answers to a question the agent closed meanwhile are only sent.
 */
export function pointsSent(
  ledger: Ledger,
  item: Item,
  answers: PointAnswers,
  now: number,
  last: LastAction | undefined,
  sending: readonly string[],
): { ledger: Ledger; message: string; isSettled: boolean; saved: Pick<LastAction, 'reply' | 'points'> } | null {
  const asked = itemWithSent(item, last, sending)
  const before = asked.points ?? []
  const given = givenAnswers(answers)
  if (newAnswerCount(before, given) === 0) return null
  const label = answersLabel(before, given)
  const isSettled = ledger.items.includes(item) && isAllOk(before, given)
  const open = openSends(last)
  const arrived = withoutSends(item.points ?? [], open)
  const carried = isSettled ? withEveryOk(arrived, given) : given
  const points = withAnswersSent(item.points ?? [], isSettled ? arrived : before, carried, now, open)
  const answered = { ...ledger, items: ledger.items.map(i => (i.id === item.id ? { ...i, points } : i)) }

  return {
    ledger: isSettled ? closeItem(answered, item.id, { how: 'answered', outcome: label }, now) : answered,
    message: messages.points(asked, given),
    isSettled,
    saved: { reply: label, points: { ...carried } },
  }
}
