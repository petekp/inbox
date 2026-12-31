import { expect, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { sessionView } from '../../core/view/session-view'
import { SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { INITIAL_UI } from '../src/panel'
import { drawn, firstQuestion, NOW, screenOf, strip } from './panel-harness'

const settledLines = (how: 'answered' | 'dismissed', width: number) => {
  const { id } = firstQuestion(screenOf())
  const words = 'Pinch'
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, id, { how, outcome: how === 'answered' ? words : 'Dismissed' }, NOW)
  if (how === 'answered')
    state.lastActions = {
      [id]: {
        kind: 'mark',
        action: 'answer',
        text: words,
        at: NOW,
        delivery: { state: 'held', message: words, until: NOW + SETTLED_MS, by: null },
      },
    }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const view = sessionView(state, NOW, SETTLED_MS, holds)
  const lines = drawn({ ...screenOf(), view }, INITIAL_UI, width).map(strip)
  const button = lines.findIndex(l => /u (Undo|Cancel) *$/.test(l))

  return { above: lines[button - 1] ?? '', button: lines[button] ?? '' }
}

test('Cancel and Undo start under the first word of a result on its own line, and at the title when the result is beside it', () => {
  const sending = settledLines('answered', 40)
  expect(sending.above).toMatch(/↳ Sending: Pinch *$/)
  expect(sending.button.indexOf('u Cancel')).toBe(sending.above.indexOf('Sending'))

  const dismissed = settledLines('dismissed', 40)
  expect(dismissed.above).toMatch(/^[ │]*\S Dismissed *$/)
  expect(dismissed.button.indexOf('u Undo')).toBe(dismissed.above.indexOf('Dismissed'))

  const beside = settledLines('dismissed', 120)
  expect(beside.above).toMatch(/\?.* Dismissed *$/)
  expect(beside.button.indexOf('u Undo')).toBe(beside.above.indexOf('Dismiss a glance'))
})
