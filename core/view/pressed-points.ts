import type { Item, LastAction, Ledger } from '../../types'
import { closeItem } from '../domain/ledger-close'
import { answersLabel, givenAnswers, isAllOk, newAnswerCount, withAnswersSent } from '../domain/point-answers'
import type { PointAnswers } from '../domain/point-answers'
import { itemWithSent, openSends } from '../domain/point-sends'
import { messages } from '../domain/press-messages'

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
  const points = withAnswersSent(item.points ?? [], before, given, now, openSends(last))
  const answered = { ...ledger, items: ledger.items.map(i => (i.id === item.id ? { ...i, points } : i)) }

  return {
    ledger: isSettled ? closeItem(answered, item.id, { how: 'answered', outcome: label }, now) : answered,
    message: messages.points(asked, given),
    isSettled,
    saved: { reply: label, points: given },
  }
}
