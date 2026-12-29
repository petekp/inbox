import type { Item, LastAction, Ledger } from '../../types'
import { closeItem } from '../domain/ledger-close'
import {
  answersLabel,
  givenAnswers,
  isAllOk,
  newAnswerCount,
  unconfirmedAnswers,
  withAnswersSent,
  withoutUnconfirmed,
} from '../domain/point-answers'
import type { PointAnswers } from '../domain/point-answers'
import { messages } from '../domain/press-messages'

/**
 * What a press of `answers` to the points of question `item` does, or null when it says nothing new since the row's
 * `last` action. Answers to a question the agent closed meanwhile are only sent.
 */
export function pointsSent(
  ledger: Ledger,
  item: Item,
  answers: PointAnswers,
  now: number,
  last: LastAction | undefined,
): { ledger: Ledger; message: string; isSettled: boolean; saved: Pick<LastAction, 'reply' | 'points'> } | null {
  const asked = withoutUnconfirmed(item, unconfirmedAnswers(last))
  const before = asked.points ?? []
  const given = givenAnswers(answers)
  if (newAnswerCount(before, given) === 0) return null
  const label = answersLabel(before, given)
  const isSettled = ledger.items.includes(item) && isAllOk(before, given)
  const points = withAnswersSent(before, given, now)
  const answered = { ...ledger, items: ledger.items.map(i => (i.id === item.id ? { ...i, points } : i)) }

  return {
    ledger: isSettled ? closeItem(answered, item.id, { how: 'answered', outcome: label }, now) : answered,
    message: messages.points(asked, given),
    isSettled,
    saved: { reply: label, points: given },
  }
}
