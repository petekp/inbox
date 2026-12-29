import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import {
  withLostAnswersTold,
  withMessageArrived,
  withMessageNotConfirmed,
  withMessageNotSent,
} from '../core/runtime/message-moves'
import type { Session } from '../types'
import { after, applied, changed, deliveredAs, marks, marksIn, opened, pageIn, S, sent } from './points-page-helpers'
import { read, send, T0 } from './ui-controller-helpers'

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

test('Cancel of a later Send or All good opens the page with the OKs given since an earlier Send', () => {
  const some = after(opened(), S, [
    { type: 'point-ok', name: 'Rule 1' },
    { type: 'point-ok', name: 'Rule 3' },
  ])
  const first = sent(some, 'send')
  const queued = deliveredAs(first.held, 'queued')
  const undo = { action: 'undo', id: 'i1' } as const
  for (const s of [queued, withMessageArrived(queued, 'd1')]) {
    const page = after(pageIn(s, first.ui), s, [{ type: 'point-ok', name: 'Rule 2' }], T0 + 1000)
    for (const [which, last] of [
      ['send', '-'],
      ['allGood', 'ok'],
    ] as const) {
      const later = sent(page, which, s, T0 + 2000)
      const out = send(later.ui, later.held, { type: 'press', press: undo, by: 'click' }, T0 + 2100).ui
      expect(read(out, later.held, T0 + 2110).ui.pointsPage).toBe(null)
      const back = read(out, applied(later.held, undo, T0 + 2100), T0 + 2120)
      expect(back.ui.pointsPage?.id).toBe('i1')
      expect(marks(back.ui, applied(later.held, undo, T0 + 2100))).toEqual(['ok sent', 'ok', 'ok sent', last])
    }
  }
})

test('Cancel that comes after its Send left keeps the page closed', () => {
  const some = after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }])
  const { ui, held } = sent(some, 'send')
  const undo = { action: 'undo', id: 'i1' } as const
  const out = send(ui, held, { type: 'press', press: undo, by: 'click' }, T0 + 100).ui
  const queued = deliveredAs(held, 'queued')
  for (const s of [held, queued, withMessageArrived(queued, 'd1')])
    expect(read(out, s, T0 + 200).ui.pointsPage).toBe(null)
})

test('a late All good leaves a question open that the person has replied to since, whatever they press next', () => {
  const lost = withMessageNotConfirmed(deliveredAs(sent(opened(), 'allGood').held, 'queued'), 'd1')
  const typed = applied(lost, { action: 'type', id: 'i1', text: 'Wait, do not start yet' }, T0 + 2000)
  const bothRead = withMessageArrived(withMessageArrived(deliveredAs(typed, 'queued', 'd2'), 'd1'), 'd2')
  const explained = deliveredAs(applied(bothRead, { action: 'explain', id: 'i1' }, T0 + 3000), 'queued', 'd3')
  for (const s of [withMessageArrived(explained, 'd3'), withMessageNotConfirmed(explained, 'd3')])
    expect(s.ledger.items.some(i => i.id === 'i1')).toBe(true)
})
