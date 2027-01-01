import { expect, test } from 'bun:test'

import type { Delivery } from '../../types'
import { closeItem } from '../../core/domain/ledger-close'
import { sessionView } from '../../core/view/session-view'
import { QUEUED_AFTER_MS, SETTLED_MS } from '../../core/view/timing'
import { demoState } from '../src/demo'
import { INITIAL_UI } from '../src/panel'
import { drawn, firstQuestion, NOW, screenOf, strip } from './panel-harness'

const HELD: Delivery = { state: 'held', message: 'Pinch', until: NOW + SETTLED_MS, by: null }

const settledScreen = (
  how: 'answered' | 'dismissed',
  width: number,
  delivery: Delivery | null = HELD,
  turnsSinceClose = 0,
) => {
  const { id } = firstQuestion(screenOf())
  const words = 'Pinch'
  const state = demoState(NOW)
  state.ledger = closeItem(state.ledger, id, { how, outcome: how === 'answered' ? words : 'Dismissed' }, NOW)
  state.ledger = { ...state.ledger, turn: state.ledger.turn + turnsSinceClose }
  if (how === 'answered')
    state.lastActions = {
      [id]: {
        kind: 'mark',
        action: 'answer',
        text: words,
        at: NOW,
        ...(delivery ? { delivery } : {}),
      },
    }
  const holds = { replies: {}, discarded: {}, shownSince: NOW, listInput: null }
  const view = sessionView(state, NOW, SETTLED_MS, holds)

  return drawn({ ...screenOf(), view }, INITIAL_UI, width).map(strip)
}

const settledLines = (how: 'answered' | 'dismissed', width: number) => {
  const lines = settledScreen(how, width)
  const button = lines.findIndex(l => /u (Undo|Cancel) *$/.test(l))

  return { above: lines[button - 1] ?? '', button: lines[button] ?? '' }
}

test('Cancel and Undo start under the first word of a result on its own line, and at the title when the result is beside it', () => {
  const sending = settledLines('answered', 40)
  expect(sending.above).toMatch(/↳ Sending: Pinch *$/)
  expect(sending.button.indexOf('u Cancel')).toBe(sending.above.indexOf('Sending'))

  const dismissed = settledLines('dismissed', 40)
  expect(dismissed.above).toMatch(/^[ │]*Dismissed *$/)
  expect(dismissed.button.indexOf('u Undo')).toBe(dismissed.above.indexOf('Dismissed'))

  const beside = settledLines('dismissed', 120)
  expect(beside.above).toMatch(/\?.* Dismissed *$/)
  expect(beside.button.indexOf('u Undo')).toBe(beside.above.indexOf('1) Dismiss a glance'))
})

test('a numbered question keeps its title, number and result in place while its answer goes out, at each width where a result could start to fit beside the title', () => {
  const words = 'Dismiss a glance'
  const steps: (Delivery | null)[] = [
    HELD,
    { state: 'held', message: 'Pinch', until: NOW + SETTLED_MS, by: null, waitsForMessage: true },
    { state: 'queued', message: 'Pinch', sentAt: NOW },
    { state: 'queued', message: 'Pinch', sentAt: NOW - QUEUED_AFTER_MS },
    { state: 'unconfirmed', message: 'Pinch' },
    { state: 'arrived' },
    null,
  ]
  const AGE_AND_MARGIN_CELLS = 11
  const titleLineCells = (step: Delivery | null) =>
    (settledScreen('answered', 140, step).find(l => l.includes(words)) ?? '').trimEnd().length
  const fitsAt = steps.map(step => titleLineCells(step) + AGE_AND_MARGIN_CELLS)
  for (const width of new Set([40, 140, ...fitsAt.flatMap(w => [w - 1, w])])) {
    const open = drawn(screenOf(), INITIAL_UI, width)
      .map(strip)
      .find(l => l.includes(words))
    const turnsLater = [...steps.map(step => ({ step, turns: 0 })), ...steps.map(step => ({ step, turns: 1 }))]
    const places = turnsLater.map(({ step, turns }) => {
      const lines = settledScreen('answered', width, step, turns)
      const titleAt = lines.findIndex(l => l.includes(words))

      return {
        title: lines[titleAt]?.indexOf(`1) ${words}`),
        hasMark: /^.├─ \S  1\)/.test(lines[titleAt] ?? ''),
        resultUnder: lines.slice(titleAt).findIndex(l => l.includes('↳')),
      }
    })
    expect(places).toEqual(places.map(() => ({ ...places[0]!, title: open?.indexOf(`1) ${words}`), hasMark: true })))
  }
})
