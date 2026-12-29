import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { emptySession } from '../core/view/session-files'
import { withLostAnswersTold, withMessageArrived, withMessageNotConfirmed } from '../core/runtime/message-moves'
import { reopenedOnRefusal } from '../core/runtime/remote-command-state'
import { appliedCatchUp, forkedFrom } from '../core/runtime/session-status'
import { withArrival, withFailure, withUnconfirmed } from '../core/view/press-reducer'
import type { UiState } from '../core/view/ui-controller-types'
import type { Session } from '../types'
import {
  after,
  applied,
  changed,
  comment,
  deliveredAs,
  marks,
  messageOf,
  opened,
  S,
  sent,
  shown,
  twoAnswered,
} from './points-page-helpers'
import { openOn, question, read, send, T0, withItems } from './ui-controller-helpers'

test('a send taken back after it was saved leaves each point the answer it had before', () => {
  const first = sent(twoAnswered(), 'send')
  const again = after(
    first.ui,
    first.held,
    [{ type: 'open-points', id: 'i1' }, ...comment('Rule 1', 'No, wait')],
    T0 + 100,
  )
  const second = sent(again, 'send', first.held, T0 + 200)
  const { ledger } = reopenedOnRefusal(second.held, 'i1', T0 + 200)
  expect(ledger.items.find(i => i.id === 'i1')?.points?.map(p => p.answer?.comment)).toEqual([
    null,
    undefined,
    'Only when long',
    undefined,
  ])
})

const endedUnconfirmed = (s: Session, id = 'd1'): Session => ({
  ...s,
  lastActions: withUnconfirmed(s.lastActions, 'sent', undefined, id),
})

const arrivedIn = (s: Session, id = 'd1'): Session => ({
  ...s,
  lastActions: withArrival(s.lastActions, 'sent', undefined, id),
})

function refusedIn(s: Session, at: number, id = 'd1'): Session {
  const lastActions = withFailure(s.lastActions, ['i1'], at, 'The session is busy.', id)

  return { ...s, lastActions, ledger: reopenedOnRefusal(s, 'i1', at).ledger }
}

const OPEN = { type: 'open-points', id: 'i1' } as const
const FIRST_SENT = T0 + 30

const pageIn = (s: Session, look = openOn(s).ui, at = T0 + 900) => after(read(look, s, at).ui, s, [OPEN], at + 1)
const marksIn = (s: Session, look?: UiState) => marks(pageIn(s, look), s)

const shorterSent = () => {
  const { held, ui } = sent(after(opened(), S, comment('Rule 1', 'Shorter')), 'send')

  return { ui, held, queued: deliveredAs(held, 'queued') }
}

function replied(ui: UiState, s: Session, at: number) {
  const press = { action: 'type', id: 'i1', text: 'One more thing' } as const
  const typing = after(
    ui,
    s,
    [
      { type: 'open-field', id: 'i1' },
      { type: 'edit-draft', id: 'i1', text: press.text },
    ],
    at,
  )

  return { ui: send(typing, s, { type: 'press', press, by: 'key' }, at + 10).ui, s: applied(s, press, at + 10) }
}

const answersIn = (s: Session) => s.ledger.items.find(i => i.id === 'i1')?.points?.map(p => p.answer?.comment)

test('answers nothing says arrived are not sent, here and in an app that did not send them, and go again', () => {
  const { held, ui } = sent(twoAnswered(), 'send')
  const lost = deliveredAs(held, 'unconfirmed')
  const page = [{ type: 'open-points', id: 'i1' }] as const
  for (const look of [read(ui, lost, T0 + 90).ui, openOn(lost).ui]) {
    const back = after(look, lost, [...page], T0 + 100)
    expect(marks(back, lost)).toEqual(['ok', '-', 'comment', '-'])
    const again = sent(back, 'send', lost, T0 + 200)
    expect(messageOf(again.held)).toBe(messageOf(held))
  }
  const explained = applied(lost, { action: 'explain', id: 'i1' }, T0 + 200)
  expect(marks(after(read(ui, explained, T0 + 210).ui, explained, [...page], T0 + 220), explained)[0]).toBe('ok')
})

test('answers of another app that nothing says arrived join the ones not sent here, once', () => {
  const first = sent(after(opened(), S, comment('Rule 1', 'Shorter')), 'send')
  const lost = deliveredAs(first.held, 'unconfirmed')
  const here = after(openOn(first.held).ui, first.held, [
    { type: 'open-points', id: 'i1' },
    { type: 'point-ok', name: 'Rule 2' },
  ])
  const stillOpen = read(here, lost, T0 + 90).ui
  const reopened = after(here, lost, [{ type: 'leave-points' }, { type: 'open-points', id: 'i1' }], T0 + 90)
  for (const ui of [stillOpen, reopened]) {
    expect(marks(ui, lost)).toEqual(['comment', 'ok', '-', '-'])
    expect(messageOf(sent(ui, 'send', lost, T0 + 200).held)).toContain('Comment on 1 Rule 1: Shorter')
  }
  const emptied = after(
    reopened,
    lost,
    [...comment('Rule 1', ''), { type: 'leave-points' }, { type: 'open-points', id: 'i1' }],
    T0 + 100,
  )
  expect(marks(read(emptied, lost, T0 + 110).ui, lost)).toEqual(['-', 'ok', '-', '-'])
})

test('a typed reply, sent or cancelled, leaves answers that nothing says arrived unsent until their message arrives', () => {
  const { held, ui } = sent(after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }]), 'send')
  const lost = deliveredAs(held, 'unconfirmed')
  const reply = replied(read(ui, lost, T0 + 90).ui, lost, T0 + 100)
  expect(Object.keys(reply.ui.drafts.i1?.points ?? {})).toEqual(['Rule 1'])
  const cancelled = applied(reply.s, { action: 'undo', id: 'i1' }, T0 + 120)
  for (const s of [reply.s, cancelled]) {
    expect(marksIn(s)[0]).toBe('ok')
    expect(marksIn(arrivedIn(s))[0]).toBe('ok sent')
  }
  expect(marksIn(reply.s, reply.ui)[0]).toBe('ok')
})

test('sends that fail in order leave no answer sent, also when the later one closed the question', () => {
  const first = sent(after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }]), 'send')
  const rest = after(openOn(first.held).ui, first.held, [{ type: 'open-points', id: 'i1' }], T0 + 100)
  const second = sent(rest, 'allGood', first.held, T0 + 200).held
  const told = { ...second, told: { inbox: 'the open rows', closed: ['i1'] } }
  const one = reopenedOnRefusal(told, 'i1', T0 + 30)
  expect([one.ledger.items.some(i => i.id === 'i1'), one.told]).toEqual([false, told.told])
  const both = reopenedOnRefusal(one, 'i1', T0 + 200)
  expect(answersIn(both)).toEqual([undefined, undefined, undefined, undefined])
})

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

test('a send that failed after a later one took its place leaves only the later answers', () => {
  const first = sent(after(opened(), S, comment('Rule 1', 'Shorter')), 'send')
  const queued = deliveredAs(first.held, 'queued')
  const over = after(openOn(queued).ui, queued, [
    { type: 'open-points', id: 'i1' },
    { type: 'point-ok', name: 'Rule 1' },
  ])
  const second = sent(over, 'send', queued, T0 + 200)
  const failed = reopenedOnRefusal(second.held, 'i1', T0 + 30)
  expect(answersIn({ ...S, ledger: failed.ledger })).toEqual([null, undefined, undefined, undefined])
  const both = reopenedOnRefusal(failed, 'i1', T0 + 200)
  expect(answersIn({ ...S, ledger: both.ledger })).toEqual([undefined, undefined, undefined, undefined])
})

test('a comment whose message is lost after a later Send went out is offered again in every app', () => {
  const { held, ui, queued } = shorterSent()
  expect(messageOf(held)).toContain('Shorter')
  const over = after(
    pageIn(queued, openOn(queued).ui, T0 + 100),
    queued,
    [{ type: 'point-ok', name: 'Rule 2' }],
    T0 + 110,
  )
  const later = sent(over, 'send', queued, T0 + 200)
  const laterSent = deliveredAs(later.held, 'queued', 'd2')
  expect(marksIn(laterSent)).toEqual(['comment sent', 'ok sent', '-', '-'])
  for (const lost of [endedUnconfirmed(laterSent), refusedIn(laterSent, FIRST_SENT)])
    for (const look of [ui, later.ui, openOn(lost).ui]) {
      expect(marksIn(lost, look)).toEqual(['comment', 'ok sent', '-', '-'])
      const again = sent(pageIn(lost, look), 'send', lost, T0 + 950)
      expect(messageOf(again.held)).toContain('Comment on 1 Rule 1: Shorter')
    }
  expect(marksIn(arrivedIn(endedUnconfirmed(laterSent)))).toEqual(['comment sent', 'ok sent', '-', '-'])
})

test('a comment sent just before a typed reply is kept when its message is lost, also once the question has no points', () => {
  const { ui, queued } = shorterSent()
  const reply = replied(read(ui, queued, T0 + 90).ui, queued, T0 + 100)
  const lost = refusedIn(reply.s, FIRST_SENT)
  expect(marksIn(lost, reply.ui)[0]).toBe('comment')
  const plain = withItems(lost, [question('i1'), question('i2')])
  const asked = read(reply.ui, plain, T0 + 200).ui
  const settled = read(asked, arrivedIn(deliveredAs(plain, 'queued', 'd2'), 'd2'), T0 + 300).ui
  expect(settled.drafts.i1?.text).toBe('Rule 1: Shorter')
})

test('an empty comment field does not hide a comment that nothing says arrived, and Send takes it along', () => {
  const { held } = shorterSent()
  const here = after(
    pageIn(held, openOn(held).ui, T0 + 50),
    held,
    [
      { type: 'point-field', name: 'Rule 1' },
      { type: 'point-comment', text: '' },
      { type: 'point-ok', name: 'Rule 2' },
    ],
    T0 + 60,
  )
  const lost = deliveredAs(held, 'unconfirmed')
  const now = read(here, lost, T0 + 90).ui
  expect(marks(now, lost)).toEqual(['comment', 'ok', '-', '-'])
  expect(messageOf(sent(now, 'send', lost, T0 + 200).held)).toContain('Comment on 1 Rule 1: Shorter')
})

test('an app never sends another app’s old comment over the newer one that arrived', () => {
  const { ui, queued } = shorterSent()
  const lost = endedUnconfirmed(queued)
  const here = after(pageIn(lost, openOn(lost).ui, T0 + 100), lost, [{ type: 'point-ok', name: 'Rule 2' }], T0 + 110)
  expect(marks(here, lost)).toEqual(['comment', 'ok', '-', '-'])
  const there = after(pageIn(lost, ui, T0 + 120), lost, comment('Rule 1', 'Shorter still'), T0 + 130)
  const newer = arrivedIn(deliveredAs(sent(there, 'send', lost, T0 + 200).held, 'queued', 'd2'), 'd2')
  const now = read(here, newer, T0 + 300).ui
  expect(shown(now, newer).points[0]).toMatchObject({ comment: 'Shorter still', isSent: true })
  expect(messageOf(sent(now, 'send', newer, T0 + 400).held)).not.toContain('Shorter')
})

test('a press made while answers are still on their way out leaves them sent until their message is lost', () => {
  const { held } = shorterSent()
  const running = deliveredAs(held, 'unconfirmed')
  const record = {
    text: 'sent',
    press: null,
    at: FIRST_SENT,
    row: 'i1',
    queuedId: null,
    pressedAt: FIRST_SENT,
    deliveryId: 'd1',
    phase: 'attempting',
  } as const
  const explained = applied({ ...running, sent: [record] }, { action: 'explain', id: 'i1' }, T0 + 100)
  expect(marksIn(explained)[0]).toBe('comment sent')
  expect(marksIn({ ...explained, sent: [] })[0]).toBe('comment')
})

test('Cancel of a later Send leaves the answers of an earlier one that arrived meanwhile', () => {
  const { queued } = shorterSent()
  const over = after(
    pageIn(queued, openOn(queued).ui, T0 + 100),
    queued,
    [{ type: 'point-ok', name: 'Rule 1' }],
    T0 + 110,
  )
  const { held } = sent(over, 'send', queued, T0 + 200)
  const cancelled = applied(arrivedIn(held), { action: 'undo', id: 'i1' }, T0 + 210)
  expect(marksIn(cancelled)).toEqual(['comment sent', '-', '-', '-'])
})

test('an answer the person takes back stays out after they send the rest', () => {
  const { ui, queued } = shorterSent()
  const lost = endedUnconfirmed(queued)
  const without = after(
    pageIn(lost, ui, T0 + 100),
    lost,
    [...comment('Rule 1', ''), { type: 'point-ok', name: 'Rule 2' }],
    T0 + 110,
  )
  const { held, ui: out } = sent(without, 'send', lost, T0 + 200)
  const done = arrivedIn(deliveredAs(held, 'queued', 'd2'), 'd2')
  expect(marksIn(done, out)).toEqual(['-', 'ok sent', '-', '-'])
})

const plainOf = (s: Session) => withItems(s, [question('i1'), question('i2')])

test('a comment that arrived while a typed reply waits is not offered again once the agent removed its point', () => {
  const { ui, queued } = shorterSent()
  const reply = replied(read(ui, queued, T0 + 90).ui, queued, T0 + 100)
  const told = changed(arrivedIn(deliveredAs(reply.s, 'queued', 'd2')), points => points.slice(1))
  for (const s of [told, arrivedIn(told, 'd2')])
    expect(shown(pageIn(s, read(reply.ui, s, T0 + 200).ui), s).send.press).toBe(null)
})

test('a comment lost before a later Send opens the reply field of every app once the question has no points', () => {
  const { ui, queued } = shorterSent()
  const over = after(pageIn(queued, ui, T0 + 100), queued, [{ type: 'point-ok', name: 'Rule 2' }], T0 + 110)
  const later = sent(over, 'send', queued, T0 + 200)
  const bothSent = deliveredAs(later.held, 'queued', 'd2')
  const firstLost = endedUnconfirmed(bothSent)
  const bothLost = endedUnconfirmed(firstLost, 'd2')
  const fieldIn = (s: Session, look: UiState) =>
    after(read(look, s, T0 + 400).ui, s, [{ type: 'open-field', id: 'i1' }], T0 + 410)
  for (const lost of [bothLost, arrivedIn(firstLost, 'd2')])
    for (const look of [read(later.ui, lost, T0 + 300).ui, openOn(lost).ui])
      expect(fieldIn(plainOf(lost), look).drafts.i1?.text).toBe('Rule 1: Shorter')

  const press = { action: 'type', id: 'i1', text: 'Rule 1: Much shorter' } as const
  const replyOut = applied(plainOf(bothLost), press, T0 + 500)
  const replySent = deliveredAs(replyOut, 'queued', 'd3')
  const wordsIn = (s: Session) => fieldIn(s, openOn(s).ui).drafts.i1?.text
  const explain = { action: 'explain', id: 'i1' } as const
  for (const s of [replyOut, replySent, arrivedIn(replySent, 'd3'), applied(replySent, explain, T0 + 600)])
    expect(wordsIn(s)).toBe('')
  for (const s of [refusedIn(replySent, T0 + 500, 'd3'), applied(replyOut, { action: 'undo', id: 'i1' }, T0 + 510)])
    expect(wordsIn(s)).toBe('Rule 1: Shorter')
})

test('a reply takes the place of only the lost comments it carries', () => {
  const lost = plainOf(endedUnconfirmed(shorterSent().queued))
  const typed = (text: string, s = lost) => {
    const queued = deliveredAs(applied(s, { action: 'type', id: 'i1', text }, T0 + 500), 'queued', 'd2')
    return arrivedIn(queued, 'd2')
  }
  const isOffered = (s: Session) => {
    const field = after(openOn(s).ui, s, [{ type: 'open-field', id: 'i1' }], T0 + 610)
    return field.drafts.i1?.text === 'Rule 1: Shorter'
  }
  expect(isOffered(typed('Rule 1: Shorter, please'))).toBe(false)
  expect(isOffered(typed('One more thing'))).toBe(true)
  expect(isOffered(typed('Shorter words please'))).toBe(true)
  expect(isOffered(typed('One more thing\nShorter'))).toBe(false)
  const lostLater = typed('One more thing', plainOf(shorterSent().queued))
  expect(isOffered(endedUnconfirmed(lostLater))).toBe(true)

  const pointsBack = withItems(typed('Rule 1: Shorter'), S.ledger.items)
  expect(marksIn(pointsBack)[0]).toBe('-')
})

test('the reply field stays empty while the reply that carries a lost comment is still being sent', () => {
  const lost = plainOf(endedUnconfirmed(shorterSent().queued))
  const out = applied(lost, { action: 'type', id: 'i1', text: 'Rule 1: Shorter' }, T0 + 500)
  const ended = endedUnconfirmed(deliveredAs(out, 'queued', 'd2'), 'd2')
  const running: Session = {
    ...ended,
    sent: [
      {
        text: '',
        press: null,
        at: T0,
        row: 'i1',
        queuedId: null,
        pressedAt: T0,
        deliveryId: 'd2',
        phase: 'attempting',
      },
    ],
  }
  const words = (s: Session) => after(openOn(s).ui, s, [{ type: 'open-field', id: 'i1' }], T0 + 610).drafts.i1?.text
  expect(words(running)).toBe('')
  expect(words(ended)).toBe('Rule 1: Shorter')
})

test('a comment the person took back stays out of the reply field once the question has no points', () => {
  const both = after(opened(), S, [...comment('Rule 1', 'Shorter'), ...comment('Rule 2', 'Longer')])
  const { held, ui } = sent(both, 'send')
  const lost = endedUnconfirmed(deliveredAs(held, 'queued'))
  const page = after(pageIn(lost, ui, T0 + 100), lost, [...comment('Rule 1', ''), { type: 'leave-points' }], T0 + 110)
  const plain = plainOf(lost)
  const open = { type: 'open-field', id: 'i1' } as const
  const field = after(read(page, plain, T0 + 200).ui, plain, [open], T0 + 210)
  expect(field.drafts.i1?.text).toBe('Rule 2: Longer')
  const discarded = after(field, plain, [{ type: 'close-field', id: 'i1', isDiscard: true }, open], T0 + 220)
  expect(discarded.drafts.i1?.text).toBe('Rule 2: Longer')
})

test('an answer given again to a point the agent took out and put back stays in the draft', () => {
  const { held, ui } = sent(after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }]), 'send')
  const told = arrivedIn(deliveredAs(held, 'queued'))
  const back = changed(told, points => points.map(({ answer: _answer, ...p }) => p))
  const page = after(pageIn(back, ui), back, [{ type: 'point-ok', name: 'Rule 1' }, { type: 'leave-points' }], T0 + 910)
  expect(marksIn(back, page)[0]).toBe('ok')
})

test('a question stays open while an answer to one of its points is lost, whatever the inbox model says', () => {
  const closed = [{ id: 'i1', outcome: 'Shorter' }]
  const update = { closed, added: [], helped: [], updated: [], asked: [], todos: [] }
  const openAfter = (s: Session) => {
    const answer = { update, conversation: null, askedAt: T0 + 500 }
    return appliedCatchUp(s, s, answer, T0 + 600, false).ledger.items.some(i => i.id === 'i1')
  }
  const all = after(opened(), S, [
    ...comment('Rule 1', 'Shorter'),
    ...[2, 3, 4].map(n => ({ type: 'point-ok', name: `Rule ${n}` }) as const),
  ])
  const queued = deliveredAs(sent(all, 'send').held, 'queued')
  expect(openAfter(endedUnconfirmed(queued))).toBe(true)
  expect(openAfter(arrivedIn(queued))).toBe(false)

  const told = arrivedIn(queued)
  const newer = after(pageIn(told), told, comment('Rule 1', 'Much shorter'), T0 + 950)
  const again = deliveredAs(sent(newer, 'send', told, T0 + 960).held, 'queued', 'd2')
  expect(openAfter(endedUnconfirmed(again, 'd2'))).toBe(true)
  expect(openAfter(arrivedIn(again, 'd2'))).toBe(false)
})

test('a forked session has only the answers that reached the agent', () => {
  const { queued } = shorterSent()
  const inFork = (s: Session) => answersIn(forkedFrom(emptySession(), s))?.[0]
  expect(inFork(queued)).toBe(undefined)
  expect(inFork(endedUnconfirmed(queued))).toBe(undefined)
  expect(inFork(arrivedIn(queued))).toBe('Shorter')
})
