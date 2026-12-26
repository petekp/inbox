import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { pressOn } from '../core/runtime/session-presses'
import { withLasts } from '../core/view/pressed'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { RowPress } from '../core/domain/presses'
import type { SettledOutcome } from '../core/view/ui-controller-types'
import type { Session } from '../types'
import { openOn, question, read, send, sessionWith, T0 } from './ui-controller-helpers'

const S = sessionWith({ items: [question('i1'), question('i2')] })
const OK: SettledOutcome = { error: null, note: null, isUnconfirmed: false }
const REFUSED: SettledOutcome = { error: null, note: 'stale', isUnconfirmed: false }
const FOCUS = { kind: 'focus-field', id: 'i1' } as const

function applied(s: Session, press: RowPress, at: number): Session {
  const texts = { comparePage: '', compareInBackground: false }
  const r = pressOn(s, press, at, { settleWindowMs: SETTLED_MS, holds: NO_HOLDS }, texts)
  if ('stale' in r) throw new Error('the press went stale')

  return { ...s, ledger: r.ledger, lastActions: withLasts(s.lastActions, r.lasts, r.drop) }
}

function cancelled() {
  const reply = { action: 'type', id: 'i1', text: 'Use Node' } as const
  const { ui } = openOn(S)
  const typing = send(ui, S, { type: 'open-field', id: 'i1' }, T0 + 10)
  const drafted = send(typing.ui, S, { type: 'edit-draft', id: 'i1', text: reply.text }, T0 + 20)
  const sent = send(drafted.ui, S, { type: 'press', press: reply, by: 'click' }, T0 + 30)
  const held = applied(S, reply, T0 + 30)
  const settled = send(sent.ui, held, { type: 'press-settled', pressId: 1, outcome: OK }, T0 + 40)
  const shown = read(settled.ui, held, T0 + 50)
  const cancel = { action: 'undo', id: 'i1' } as const
  const pressed = send(shown.ui, held, { type: 'press', press: cancel, by: 'click' }, T0 + 900)

  return { held, ui: pressed.ui, back: applied(held, cancel, T0 + 900) }
}

test('Cancel on a typed reply opens its field with the words, whether the row opens before the Cancel is answered or after', () => {
  const { held, ui, back } = cancelled()
  const openedFirst = read(ui, back, T0 + 910)
  expect(openedFirst.commands).toContainEqual(FOCUS)
  const answeredLater = send(openedFirst.ui, back, { type: 'press-settled', pressId: 2, outcome: OK }, T0 + 950)
  const answeredFirst = send(ui, held, { type: 'press-settled', pressId: 2, outcome: OK }, T0 + 910)
  const openedLater = read(answeredFirst.ui, back, T0 + 950)
  expect(openedLater.commands).toContainEqual(FOCUS)
  for (const end of [answeredLater, openedLater]) {
    const next = read(end.ui, back, T0 + 2000).ui
    expect([next.typing, next.drafts.i1?.text]).toEqual(['i1', 'Use Node'])
  }
})

test('a refused Cancel closes the field it opened, and the words stay until the reply arrives', () => {
  const { held, ui, back } = cancelled()
  const opened = read(ui, back, T0 + 910)
  const refused = send(opened.ui, held, { type: 'press-settled', pressId: 2, outcome: REFUSED }, T0 + 950).ui
  expect([refused.typing, refused.drafts.i1?.text]).toEqual([null, 'Use Node'])
})

test('Cancel puts a typed reply’s words back in its field after the person opened the field empty meanwhile', () => {
  const reply = { action: 'type', id: 'i1', text: 'Use Node' } as const
  const { ui } = openOn(S)
  const typing = send(ui, S, { type: 'open-field', id: 'i1' }, T0 + 10)
  const sent = send(typing.ui, S, { type: 'press', press: reply, by: 'key' }, T0 + 30)
  const held = applied(S, reply, T0 + 30)
  const opened = send(read(sent.ui, held, T0 + 40).ui, held, { type: 'open-field', id: 'i1' }, T0 + 50)
  expect(opened.ui.drafts.i1?.text).toBe('')
  const cancel = { action: 'undo', id: 'i1' } as const
  const pressed = send(opened.ui, held, { type: 'press', press: cancel, by: 'click' }, T0 + 900)
  const back = read(pressed.ui, applied(held, cancel, T0 + 900), T0 + 910).ui
  expect([back.typing, back.drafts.i1?.text]).toEqual(['i1', 'Use Node'])
})
