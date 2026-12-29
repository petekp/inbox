import type { Closed, Ledger } from '../../types'
import { reopenFinding, reopenItem } from './ledger-close'
import { isPersonsAnswer } from './ledger-update-checks'
import { withAnswersTakenBack } from './point-answers'

/** How the person closes a row. An `update` close of a question can record their answer too, as its outcome says. */
const PERSONS_CLOSES: ReadonlySet<Closed['how']> = new Set(['answered', 'done', 'dismissed'])

/** Whether question, task or finding `id` is open in `ledger`. */
export const isRowOpen = (ledger: Ledger, id: string): boolean =>
  ledger.items.some(i => i.id === id) || ledger.findings.some(f => f.id === id)

/**
 * `ledger` with row `id` open again after the message of its press at `at` was not sent, when that press closed the
 * row, or anything but the person closed it since. A row the person answered, finished or dismissed since stays closed.
 * The answers that message gave to a question's points are taken back.
 */
export function reopenOnFailure(ledger: Ledger, id: string, at: number): Ledger {
  if (isRowOpen(ledger, id)) return withAnswersTakenBack(ledger, id, at)
  const closed = ledger.closed.findLast(c => c.id === id)
  if (closed) {
    const isClosedByPress = closed.how === 'answered' && closed.at === at
    const isAnsweredInChat = closed.how === 'update' && isPersonsAnswer(closed.outcome)
    const reopens = isClosedByPress || (closed.at >= at && !PERSONS_CLOSES.has(closed.how) && !isAnsweredInChat)

    return withAnswersTakenBack(closed.item && reopens ? reopenItem(ledger, id) : ledger, id, at)
  }
  const finding = ledger.closedFindings.findLast(f => f.id === id)

  return finding && finding.closedAt >= at && !PERSONS_CLOSES.has(finding.how) ? reopenFinding(ledger, id) : ledger
}
