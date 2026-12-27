import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withArrival } from '../core/view/press-reducer'
import { recordPress } from '../core/view/pressed'
import { allRows } from '../core/view/rows'
import type { SettledOutcome } from '../core/view/ui-controller-types'
import type { LastAction, Session } from '../types'
import {
  closedByAgent,
  openOn,
  question,
  read,
  replyAction,
  send,
  sessionWith,
  T0,
  viewOf,
  withLastAction,
} from './ui-controller-helpers'

const S = sessionWith({ items: [question('i1'), question('i2')] })
const OK: SettledOutcome = { error: null, note: null, isUnconfirmed: false }

function sent(text = 'Use Node') {
  const { ui } = openOn(S)
  const typing = send(ui, S, { type: 'open-field', id: 'i1' }, T0 + 10)
  const drafted = send(typing.ui, S, { type: 'edit-draft', id: 'i1', text }, T0 + 20)

  return send(drafted.ui, S, { type: 'press', press: { action: 'type', id: 'i1', text }, by: 'key' }, T0 + 30)
}

const withReply = (delivery: LastAction['delivery'], s: Session = S) =>
  withLastAction(s, 'i1', replyAction('Use Node', T0 + 35, delivery))

test('a field opened while the host holds its row’s reply is empty, and the words come back once it closes if the reply failed', () => {
  const run = sent()
  const held = withReply({ state: 'held', message: 'Use Node', until: T0 + 60, by: null })
  const queued = withReply({ state: 'queued', message: 'Use Node' })
  const failed = withReply({ state: 'failed', reason: 'closed' })
  for (const saved of [held, queued]) {
    const shown = read(run.ui, saved, T0 + 40).ui
    const opened = send(shown, saved, { type: 'open-field', id: 'i1' }, T0 + 50).ui
    expect(opened.drafts.i1?.text).toBe('')
    const refused = read(opened, failed, T0 + 60).ui
    expect([refused.typing, refused.drafts.i1?.text]).toEqual(['i1', ''])
    for (const isDiscard of [false, true]) {
      const closed = send(refused, failed, { type: 'close-field', id: 'i1', isDiscard }, T0 + 70).ui
      expect(closed.drafts.i1?.text).toBe('Use Node')
    }
    const typed = send(refused, failed, { type: 'edit-draft', id: 'i1', text: 'Use Bun' }, T0 + 65).ui
    const kept = send(typed, failed, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 70).ui
    expect(kept.drafts.i1?.text).toBe('Use Bun')
  }
})

test('a delivered reply does not come back as a draft when another press replaces it as the row’s last action', () => {
  const run = sent()
  const queued = withLastAction(S, 'i1', replyAction('Use Node', T0 + 35, { state: 'queued', message: 'Use Node' }))
  const settled = send(run.ui, queued, { type: 'press-settled', pressId: 1, outcome: OK }, T0 + 40).ui
  const shown = read(settled, queued, T0 + 45).ui
  const explained = withLastAction(S, 'i1', { ...replyAction('', T0 + 50), action: 'explain' })
  expect(read(shown, explained, T0 + 55).ui.drafts.i1).toBe(undefined)
})

test('a reply its host saves as unconfirmed before the agent takes it leaves no draft once it arrives, so its closed row is not held', () => {
  const unconfirmed = withReply({ state: 'unconfirmed', message: 'Use Node' })
  const saved = read(sent().ui, unconfirmed, T0 + 40).ui
  const settled = send(saved, unconfirmed, { type: 'press-settled', pressId: 1, outcome: OK }, T0 + 45).ui
  expect(settled.drafts.i1?.text).toBe('Use Node')
  const closed = withReply({ state: 'arrived' }, closedByAgent(S, 'i1', T0 + 50))
  const arrived = read(settled, closed, T0 + 55).ui
  expect(arrived.drafts.i1).toBe(undefined)
  expect(allRows(viewOf(closed, arrived, T0 + 55)).find(r => r.id === 'i1')?.state?.is).not.toBe('held')
})

test('a queued reply that turns unconfirmed puts its words back once, so words the person clears stay cleared', () => {
  const queued = read(sent().ui, withReply({ state: 'queued', message: 'Use Node' }), T0 + 40).ui
  const unconfirmed = withReply({ state: 'unconfirmed', message: 'Use Node' })
  const back = read(queued, unconfirmed, T0 + 50).ui
  expect(back.drafts.i1?.text).toBe('Use Node')
  const opened = send(back, unconfirmed, { type: 'open-field', id: 'i1' }, T0 + 60).ui
  const cleared = send(opened, unconfirmed, { type: 'edit-draft', id: 'i1', text: '' }, T0 + 70).ui
  const left = send(cleared, unconfirmed, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 80).ui
  expect(read(left, unconfirmed, T0 + 90).ui.drafts.i1?.text).toBe('')
})

test('Discard on the empty field of a queued reply that did not arrive puts the words back and keeps the row', () => {
  const queued = read(sent().ui, withReply({ state: 'queued', message: 'Use Node' }), T0 + 40).ui
  const opened = send(
    queued,
    withReply({ state: 'queued', message: 'Use Node' }),
    { type: 'open-field', id: 'i1' },
    T0 + 45,
  ).ui
  const closed = withReply({ state: 'unconfirmed', message: 'Use Node' }, closedByAgent(S, 'i1', T0 + 50))
  const left = send(
    read(opened, closed, T0 + 55).ui,
    closed,
    { type: 'close-field', id: 'i1', isDiscard: true },
    T0 + 60,
  ).ui
  expect(left.drafts.i1?.text).toBe('Use Node')
  expect(allRows(viewOf(closed, left, T0 + 60)).find(r => r.id === 'i1')?.state?.is).toBe('held')
})

test('opening Reply while its press is out starts empty, and a refusal restores only an unedited draft', () => {
  const queued = withReply({ state: 'queued', message: 'Use Node' })
  const sending = withReply({ state: 'unconfirmed', message: 'Use Node' })
  for (const current of [S, sending]) {
    const opened = send(sent().ui, current, { type: 'open-field', id: 'i1' }, T0 + 40).ui
    expect(opened.drafts.i1?.text).toBe('')
    const published = read(opened, queued, T0 + 45).ui
    expect(published.drafts.i1?.text).toBe('')
    const refused = withReply({ state: 'failed', reason: 'Not available' })
    for (const text of ['', 'Keep this']) {
      const edited = send(published, queued, { type: 'edit-draft', id: 'i1', text }, T0 + 50).ui
      const failed = read(edited, refused, T0 + 60).ui
      const closed = send(failed, refused, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 70).ui
      expect(closed.drafts.i1?.text).toBe(text || 'Use Node')
    }
  }
})

test('an Explain after a reply keeps its draft until the matching delivery arrives', () => {
  const sending: Session = {
    ...withReply({ state: 'unconfirmed', message: 'Use Node', id: 'delivery-1' }),
    sent: [
      {
        deliveryId: 'delivery-1',
        row: 'i1',
        text: 'Use Node',
        at: T0 + 35,
        phase: 'attempting',
        pressedAt: T0 + 35,
        press: null,
        queuedId: null,
      },
    ],
  }
  const saved = read(sent().ui, sending, T0 + 40).ui
  const settled = send(saved, sending, { type: 'press-settled', pressId: 1, outcome: OK }, T0 + 45).ui
  const reopened = send(settled, sending, { type: 'open-field', id: 'i1' }, T0 + 47).ui
  expect(reopened.drafts.i1?.text).toBe('')
  const lost: Session = { ...sending, sent: sending.sent.map(x => ({ ...x, phase: 'uncertain' })) }
  const retry = send(settled, lost, { type: 'open-field', id: 'i1' }, T0 + 48).ui
  expect(retry.drafts.i1?.text).toBe('Use Node')
  const explained = recordPress('talk', 'explain', 'Explain', { now: T0 + 50, turnsStarted: 1 }, sending.lastActions.i1)
  const replacement = withLastAction(S, 'i1', explained)
  const left = send(reopened, replacement, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 58).ui
  expect(left.drafts.i1?.text).toBe('Use Node')
  const kept = read(settled, replacement, T0 + 60).ui
  expect(kept.drafts.i1?.text).toBe('Use Node')
  for (const id of ['different', 'delivery-1']) {
    const arrived = { ...replacement, lastActions: withArrival(replacement.lastActions, 'Use Node', T0 + 35, id) }
    const closed = closedByAgent(arrived, 'i1', T0 + 65)
    const shown = read(kept, closed, T0 + 70).ui
    const row = allRows(viewOf(closed, shown, T0 + 70)).find(row => row.id === 'i1')
    expect(shown.drafts.i1?.text).toBe(id === 'different' ? 'Use Node' : undefined)
    expect(row?.state.is === 'held').toBe(id === 'different')
  }
})

test('a late arrival does not clear the same words typed into a reopened field', () => {
  const queued = withReply({ state: 'queued', message: 'Use Node' })
  const unconfirmed = withReply({ state: 'unconfirmed', message: 'Use Node' })
  const opened = send(read(sent().ui, queued, T0 + 40).ui, queued, { type: 'open-field', id: 'i1' }, T0 + 50).ui
  const edited = send(opened, queued, { type: 'edit-draft', id: 'i1', text: 'Use Node' }, T0 + 60).ui
  const closed = send(edited, unconfirmed, { type: 'close-field', id: 'i1', isDiscard: false }, T0 + 70).ui
  const arrived = read(closed, withReply({ state: 'arrived' }), T0 + 80).ui
  expect(arrived.drafts.i1?.text).toBe('Use Node')
  expect(arrived.sentReplies.i1).toBeUndefined()
})
