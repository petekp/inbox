import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  withLostAnswersTold,
  withMessageArrived,
  withMessageNotConfirmed,
  withMessageNotSent,
} from '../core/runtime/message-moves'
import type { Session } from '../types'
import { after, applied, changed, deliveredAs, marksIn, opened, pageIn, S, sent } from './points-page-helpers'
import { T0 } from './ui-controller-helpers'

test('All good that nothing says arrived opens its question, and settles it on arrival unless a point changed', () => {
  const lost = withMessageNotConfirmed(deliveredAs(sent(opened(), 'allGood').held, 'queued'), 'd1')
  expect(marksIn(lost)).toEqual(['ok', 'ok', 'ok', 'ok'])
  const outcomes = (s: Pick<Session, 'ledger'>) => s.ledger.closed.map(c => [c.id, c.how, c.outcome])
  for (const s of [withMessageArrived(lost, 'd1'), withLostAnswersTold(lost).state])
    expect(outcomes(s)).toEqual([['i1', 'answered', 'All good']])

  const other = changed(lost, points => points.map((p, i) => (i === 0 ? { ...p, text: 'New words' } : p)))
  const told = withLostAnswersTold(other)
  expect([outcomes(told.state), told.lost]).toEqual([[], []])
  expect(marksIn(withMessageArrived(other, 'd1'))).toEqual(['changed sent', 'ok sent', 'ok sent', 'ok sent'])
})

test('a question closes once an OK for every point arrived, whichever send carried them and whatever came after', () => {
  const isOpenIn = (s: Session) => s.ledger.items.some(i => i.id === 'i1')
  const lost = withMessageNotConfirmed(deliveredAs(sent(opened(), 'allGood').held, 'queued'), 'd1')
  const again = sent(pageIn(lost), 'send', lost, T0 + 2000).held
  const queued = deliveredAs(again, 'queued', 'd2')
  const undo = { action: 'undo', id: 'i1' } as const
  const typed = applied(lost, { action: 'type', id: 'i1', text: 'One more thing' }, T0 + 2000)
  const waiting = [
    withMessageNotSent(queued, 'd2', 'The session is busy.'),
    withMessageNotConfirmed(queued, 'd2'),
    applied(again, undo, T0 + 2100),
    applied(typed, undo, T0 + 2100),
  ]
  expect(waiting.map(isOpenIn)).toEqual([true, true, true, true])
  expect(waiting.map(s => isOpenIn(withMessageArrived(s, 'd1')))).toEqual([false, false, false, false])
  const arrived = [
    withMessageNotSent(withMessageArrived(queued, 'd1'), 'd2', 'The session is busy.'),
    withMessageNotConfirmed(withMessageArrived(queued, 'd1'), 'd2'),
    applied(withMessageArrived(again, 'd1'), undo, T0 + 2100),
    applied(withMessageArrived(typed, 'd1'), undo, T0 + 2100),
  ]
  expect(arrived.map(isOpenIn)).toEqual([false, false, false, false])

  const some = after(opened(), S, [
    { type: 'point-ok', name: 'Rule 1' },
    { type: 'point-ok', name: 'Rule 3' },
  ])
  const first = deliveredAs(sent(some, 'send').held, 'queued')
  const rest = deliveredAs(sent(pageIn(first), 'allGood', first, T0 + 2000).held, 'queued', 'd2')
  const bothLost = withMessageNotConfirmed(withMessageNotConfirmed(rest, 'd2'), 'd1')
  expect(isOpenIn(bothLost)).toBe(true)
  expect(isOpenIn(withMessageArrived(bothLost, 'd1'))).toBe(true)
  expect(isOpenIn(withMessageArrived(bothLost, 'd2'))).toBe(false)
})
