import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { reopenedOnRefusal } from '../core/runtime/remote-command-state'
import { pressOn } from '../core/runtime/session-presses'
import type { RowPress } from '../core/domain/presses'
import { withArrival } from '../core/view/press-reducer'
import { withLasts } from '../core/view/pressed'
import { pointsButton, pointsPage } from '../core/view/points-page'
import { allRows } from '../core/view/rows'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { settledTyped, typedPressOf, typedWords, withTypedWords } from '../core/view/typed-words'
import { restoredUi } from '../core/view/ui-controller'
import { freshUi, type SettledOutcome, type UiEvent, type UiState } from '../core/view/ui-controller-types'
import type { Item, Point, Session } from '../types'
import { LOOK, openOn, question, read, send, sessionWith, T0, viewOf, withItems } from './ui-controller-helpers'

const point = (n: number): Point => ({ name: `Rule ${n}`, text: `Text ${n}` })
const asked = (points: Point[]): Item => ({ ...question('i1'), options: [], points })
const S = sessionWith({ items: [asked([1, 2, 3, 4].map(point)), question('i2')] })
const OK: SettledOutcome = { error: null, note: null, isUnconfirmed: false }
const REFUSED: SettledOutcome = { error: 'The session is busy.', note: null, isUnconfirmed: false }

function after(ui: UiState, s: Session, events: UiEvent[], at = T0 + 10): UiState {
  return events.reduce((now, event) => send(now, s, event, at).ui, ui)
}

const opened = (s = S) => after(openOn(s).ui, s, [{ type: 'open-points', id: 'i1' }])

const comment = (name: string, text: string): UiEvent[] => [
  { type: 'point-field', name },
  { type: 'point-comment', text },
  { type: 'point-field', name: null },
]

function shown(ui: UiState, s = S) {
  const page = pointsPage(ui, viewOf(s, ui, T0 + 20))
  if (!page) throw new Error('no page is open')

  return page
}

const marks = (ui: UiState, s = S) =>
  shown(ui, s).points.map(p => (p.mark ? `${p.mark}${p.isSent ? ' sent' : ''}` : '-'))

function sending(ui: UiState, which: 'send' | 'allGood', s = S): RowPress {
  const press = shown(ui, s)[which]?.press
  if (!press) throw new Error(`${which} sends nothing`)

  return press
}

function applied(s: Session, press: RowPress, at: number) {
  const texts = { comparePage: '', compareInBackground: false }
  const r = pressOn(s, press, at, { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }, texts)
  if ('stale' in r) throw new Error('the press went stale')

  return { ...s, ledger: r.ledger, lastActions: withLasts(s.lastActions, r.lasts, r.drop) }
}

function sent(ui: UiState, which: 'send' | 'allGood', s = S, at = T0 + 30) {
  const press = sending(ui, which, s)
  const out = send(ui, s, { type: 'press', press, by: 'click' }, at)
  const held = applied(s, press, at)
  const settled = send(out.ui, held, { type: 'press-settled', pressId: ui.nextPressId, outcome: OK }, at + 10)

  return { out: out.ui, held, ui: read(settled.ui, held, at + 20).ui }
}

const messageOf = (s: Session) => {
  const delivery = s.lastActions.i1?.delivery

  return delivery?.state === 'held' ? delivery.message : null
}

const changed = (s: Session, change: (points: Point[]) => Point[]): Session =>
  withItems(
    s,
    s.ledger.items.map(i => (i.points ? { ...i, points: change(i.points) } : i)),
  )

const twoAnswered = () =>
  after(opened(), S, [{ type: 'point-ok', name: 'Rule 1' }, ...comment('Rule 3', 'Only when long')])

test('a point takes an OK or a comment, each taking the other’s place, and a second OK brings the comment back', () => {
  const ui = twoAnswered()
  expect(marks(ui)).toEqual(['ok', '-', 'comment', '-'])
  const okd = after(ui, S, [{ type: 'point-ok', name: 'Rule 3' }])
  expect(marks(okd)).toEqual(['ok', '-', 'ok', '-'])
  const back = after(okd, S, [
    { type: 'point-ok', name: 'Rule 3' },
    { type: 'point-ok', name: 'Rule 1' },
  ])
  expect(marks(back)).toEqual(['-', '-', 'comment', '-'])
  expect(shown(back).points[2]?.comment).toBe('Only when long')
  expect(marks(after(back, S, comment('Rule 3', ' ')))).toEqual(['-', '-', '-', '-'])
})

test('Send names how many answers go, and All good names the points it leaves out', () => {
  const ui = twoAnswered()
  expect(shown(opened())).toMatchObject({ send: { label: 'Send', press: null }, allGood: { label: 'All good' } })
  expect(shown(ui)).toMatchObject({
    send: { label: 'Send 2 of 4' },
    allGood: { label: 'All good but 3' },
    startsAt: 'Rule 2',
  })
  const rest = after(ui, S, [{ type: 'ok-rest' }])
  expect(marks(rest)).toEqual(['ok', 'ok', 'comment', 'ok'])
  expect(shown(rest)).toMatchObject({ send: { label: 'Send' }, allGood: null, okRest: null, startsAt: null })
})

test('Send leaves the question open with its answers saved, and the row counts them', () => {
  const { held, ui } = sent(twoAnswered(), 'send')
  expect(ui.pointsPage).toBe(null)
  expect(messageOf(held)).toBe(
    'Re "Question i1":\nOK: 1 Rule 1.\nComment on 3 Rule 3: Only when long\nNot answered: 2 Rule 2, 4 Rule 4.',
  )
  const rowIn = (s: Session) => {
    const row = allRows(viewOf(s, ui, T0 + 60)).find(r => r.id === 'i1')
    if (!row) throw new Error('the row left')
    return row
  }
  expect(rowIn(held).state).toMatchObject({ delivery: 'held', undoLabel: 'Cancel', reply: '2 of 4 answered' })
  const replied = { ...held, lastActions: {} }
  expect(pointsButton(ui, rowIn(replied))?.count).toBe('2 of 4 answered')
  const again = after(ui, held, [{ type: 'open-points', id: 'i1' }], T0 + 70)
  expect(marks(again, held)).toEqual(['ok sent', '-', 'comment sent', '-'])
  expect(shown(again, held).send.press).toBe(null)
})

test('All good closes the question, and its Cancel opens the page again with every answer unsent', () => {
  const start = after(opened(), S, [{ type: 'point-ok', name: 'Rule 2' }])
  const { held, ui } = sent(start, 'allGood')
  expect(held.ledger.closed.at(-1)).toMatchObject({ id: 'i1', how: 'answered', outcome: 'All good' })
  expect(messageOf(held)).toBe('Re "Question i1":\nOK: all 4.')
  const cancel = { action: 'undo', id: 'i1' } as const
  const pressed = send(ui, held, { type: 'press', press: cancel, by: 'click' }, T0 + 900).ui
  const taken = applied(held, cancel, T0 + 900)
  expect(taken.ledger.items.find(i => i.id === 'i1')?.points?.some(p => p.answer)).toBe(false)
  const back = read(pressed, taken, T0 + 910).ui
  expect(back.pointsPage).toEqual({ id: 'i1', field: null })
  expect(marks(back, taken)).toEqual(['ok', 'ok', 'ok', 'ok'])
})

test('a refused Send opens the page again with why, and keeps the answers', () => {
  const ui = twoAnswered()
  const out = send(ui, S, { type: 'press', press: sending(ui, 'send'), by: 'click' }, T0 + 30).ui
  const back = send(out, S, { type: 'press-settled', pressId: 1, outcome: REFUSED }, T0 + 40).ui
  expect(shown(back).note).toBe('The session is busy.')
  expect(marks(back)).toEqual(['ok', '-', 'comment', '-'])
})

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

const deliveredAs = (s: Session, state: 'queued' | 'unconfirmed'): Session => {
  const last = s.lastActions.i1
  if (!last) throw new Error('the press left no last action')

  return { ...s, lastActions: { i1: { ...last, delivery: { state, message: 'sent', id: 'd1' } } } }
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
  const press = { action: 'type', id: 'i1', text: 'One more thing' } as const
  const typing = after(
    read(ui, lost, T0 + 90).ui,
    lost,
    [
      { type: 'open-field', id: 'i1' },
      { type: 'edit-draft', id: 'i1', text: press.text },
    ],
    T0 + 100,
  )
  const out = send(typing, lost, { type: 'press', press, by: 'key' }, T0 + 110).ui
  expect(Object.keys(out.drafts.i1?.points ?? {})).toEqual(['Rule 1'])
  const replied = applied(lost, press, T0 + 110)
  const cancelled = applied(replied, { action: 'undo', id: 'i1' }, T0 + 120)
  const marksIn = (s: Session, look = openOn(s).ui) =>
    marks(after(look, s, [{ type: 'open-points', id: 'i1' }], T0 + 200), s)[0]
  for (const s of [replied, cancelled]) {
    expect(marksIn(s)).toBe('ok')
    expect(marksIn({ ...s, lastActions: withArrival(s.lastActions, 'sent', T0 + 30, 'd1') })).toBe('ok sent')
  }
  expect(marksIn(replied, read(out, replied, T0 + 130).ui)).toBe('ok')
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

test('a point the agent changed loses its OK and keeps its comment, and a removed point’s comment is still sent', () => {
  const ui = twoAnswered()
  const revised = changed(S, points => points.map(p => ({ ...p, text: `${p.text}, revised` })))
  const now = read(ui, revised, T0 + 30).ui
  expect(shown(now, revised).points).toMatchObject([
    { mark: null, change: { label: 'Changed after your OK', before: { text: 'Text 1' } } },
    { mark: null, change: null },
    { mark: 'comment', change: { label: 'Changed after your comment', before: { text: 'Text 3' } } },
    { mark: null },
  ])
  expect(shown(now, revised).allGood?.label).toBe('All good but 1 and 3')
  const fewer = changed(S, points => points.slice(0, 2))
  const left = shown(read(ui, fewer, T0 + 30).ui, fewer)
  expect(left.points.at(-1)).toMatchObject({
    number: null,
    comment: 'Only when long',
    change: { label: 'Removed by the agent' },
  })
  expect(left.send.press).toMatchObject({ answers: { 'Rule 3': { comment: 'Only when long' } } })
})

test('a comment is about the point as it was when its field opened', () => {
  const typing = after(opened(), S, [
    { type: 'point-field', name: 'Rule 2' },
    { type: 'point-comment', text: 'Drop' },
  ])
  const revised = changed(S, points => points.map(p => ({ ...p, text: 'New' })))
  const typed = after(
    read(typing, revised, T0 + 30).ui,
    revised,
    [{ type: 'point-comment', text: 'Drop this' }],
    T0 + 40,
  )
  expect(shown(typed, revised).points[1]).toMatchObject({
    field: 'Drop this',
    change: { label: 'Changed after your comment' },
  })
})

test('taking an OK back brings the comment back as one on the point as it was', () => {
  const revised = changed(S, points => points.map(p => ({ ...p, text: 'New' })))
  const okd = after(read(twoAnswered(), revised, T0 + 30).ui, revised, [{ type: 'point-ok', name: 'Rule 3' }], T0 + 40)
  const back = after(okd, revised, [{ type: 'point-ok', name: 'Rule 3' }], T0 + 50)
  expect(shown(back, revised).points[2]).toMatchObject({
    comment: 'Only when long',
    change: { label: 'Changed after your comment' },
  })
})

test('answers not sent hold the row, come back after a restart, and go once their message arrives', () => {
  const { ui, held } = sent(twoAnswered(), 'send')
  const typed = typedWords(ui, held.lastActions)
  if (typed === null) throw new Error('nothing was saved')
  expect(typed.sent.i1).not.toHaveProperty('text')
  const back = withTypedWords(restoredUi(freshUi(LOOK)), typed)
  expect(back.sentReplies.i1?.points).toEqual(ui.sentReplies.i1?.points)
  const last = held.lastActions.i1
  if (!last) throw new Error('the press left no last action')
  const arrived = { ...held, lastActions: { i1: { ...last, delivery: { state: 'arrived' as const } } } }
  expect(settledTyped(typed, arrived.lastActions)).toBe(null)
  expect(read(ui, arrived, T0 + 90).ui.drafts.i1).toBe(undefined)

  const unsent = typedWords(after(twoAnswered(), S, [{ type: 'leave-points' }]), {})
  expect(Object.keys(unsent?.drafts.i1?.points ?? {})).toEqual(['Rule 1', 'Rule 3'])
  const page = { action: 'keep-typed', rows: { i1: { draft: unsent?.drafts.i1, sent: null } } }
  expect(typedPressOf(JSON.parse(JSON.stringify(page)))).not.toBe(null)
  expect(typedPressOf({ ...page, rows: { i1: { draft: { text: '', since: 1, points: { a: 1 } }, sent: null } } })).toBe(
    null,
  )
})

test('a typed reply and answers to the points keep out of each other’s way in one draft', () => {
  const typing = after(twoAnswered(), S, [
    { type: 'leave-points' },
    { type: 'open-field', id: 'i1' },
    { type: 'edit-draft', id: 'i1', text: 'One more thing' },
  ])
  const press = { action: 'type', id: 'i1', text: 'One more thing' } as const
  const out = send(typing, S, { type: 'press', press, by: 'key' }, T0 + 30).ui
  const held = applied(S, press, T0 + 30)
  const reopenedPage = after(read(out, held, T0 + 40).ui, held, [{ type: 'open-points', id: 'i1' }], T0 + 50)
  expect(marks(reopenedPage, held)).toEqual(['ok', '-', 'comment', '-'])
  expect(reopenedPage.typing).toBe(null)
})

test('the page closes with its question, and a question asked again without points gets the comments as a reply', () => {
  const ui = twoAnswered()
  const plain = withItems(S, [question('i1'), question('i2')])
  const next = read(ui, plain, T0 + 30).ui
  expect([next.pointsPage, next.drafts.i1?.text, next.drafts.i1?.points]).toEqual([
    null,
    'Rule 3: Only when long',
    undefined,
  ])
  expect(after(ui, S, [{ type: 'show-tab', tab: 'findings' }]).pointsPage).toBe(null)
})

test('a comment that nothing says arrived becomes a reply too, and one on its way does not', () => {
  const { held, ui } = sent(after(opened(), S, comment('Rule 3', 'Only when long')), 'send')
  const replyTo = (s: Session) => {
    const plain = withItems(s, [question('i1'), question('i2')])
    const seen = read(read(ui, s, T0 + 90).ui, plain, T0 + 100).ui

    return after(seen, plain, [{ type: 'open-field', id: 'i1' }], T0 + 110).drafts.i1?.text
  }
  expect(replyTo(deliveredAs(held, 'unconfirmed'))).toBe('Rule 3: Only when long')
  expect(replyTo(deliveredAs(held, 'queued'))).toBe('')
})
