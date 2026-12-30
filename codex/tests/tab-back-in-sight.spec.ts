import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeItem } from '../../core/domain/ledger-close'
import { pressOn } from '../../core/runtime/session-presses'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { inTab, item } from './tab-harness'

const isDrawn = (id: string) => document.querySelector(`[data-motion="${id}"]`) !== null

test('what changed while the Codex tab was hidden shows its final form in the first draw, and a later change moves', async context => {
  await inTab(async ({ window, state, settle, after, fades, moves, sightsSent }) => {
    let visibility = 'visible'
    Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
    const turn = async (to: 'visible' | 'hidden') => {
      visibility = to
      sightsSent.length = 0
      window.document.dispatchEvent(new window.Event('visibilitychange'))
      await settle()
      assert.deepEqual(
        sightsSent,
        [to === 'visible'],
        'the page does not tell the server at once whether it is in view',
      )
    }
    const close = (id: string) => {
      state.ledger = closeItem(state.ledger, id, { how: 'answered', outcome: 'done' }, Date.now())
    }
    const add = (id: string) => {
      state.ledger = { ...state.ledger, items: [...state.ledger.items, item(id, `Do ${id}`, Date.now())] }
    }
    await import('../src/tab')
    await settle()
    await after(10_000)
    assert.equal(isDrawn('i1') && isDrawn('i2'), true, 'the tab draws no rows')

    await turn('hidden')
    close('i1')
    add('i3')
    await after(9_000)
    fades.length = 0
    moves.length = 0
    await turn('visible')
    assert.equal(isDrawn('i1'), false, 'the row closed out of sight is drawn')
    assert.equal(isDrawn('i3'), true, 'the row that came out of sight is not drawn')
    assert.deepEqual(
      moves.map(m => m.key),
      [],
      'a row moves on the way back',
    )
    assert.deepEqual(
      fades.map(f => f.el.className),
      [],
      'something fades on the way back',
    )

    add('i4')
    await after(5_000)
    assert.ok(
      moves.some(m => m.key === 'i4'),
      'a row that comes in sight does not slide in',
    )

    close('i2')
    await after(3_100)
    assert.equal(isDrawn('i2'), true, 'the row closed in sight left at once')
    await turn('hidden')
    await after(500)
    await turn('visible')
    await after(100)
    assert.equal(isDrawn('i2'), true, 'the row closed in sight is gone after a moment out of sight')

    const ask = { ...item('i5', 'Ship it now?', Date.now()), kind: 'question' as const, options: ['Yes', 'No'] }
    state.ledger = { ...state.ledger, items: [...state.ledger.items, ask] }
    await after(20_000)
    await turn('hidden')
    const answered = pressOn(
      state,
      { id: 'i5', action: 'answer', option: 'Yes' },
      Date.now(),
      { settleWindowMs: SETTLE_WINDOW_MS, holds: { ...NO_HOLDS, shownSince: 0 } },
      { comparePage: '', compareInBackground: false },
    )
    if ('stale' in answered) throw new Error('the answer did not apply')
    Object.assign(state, { ledger: answered.ledger, lastActions: answered.lasts })
    await after(1_500)
    fades.length = 0
    moves.length = 0
    await turn('visible')
    const cancel = document.querySelector('[data-motion="i5"] .undo')?.textContent
    assert.match(cancel ?? '', /Cancel/, 'an answer pressed elsewhere out of sight comes back without its Cancel')
    assert.deepEqual([moves.map(m => m.key), fades.map(f => f.el.className)], [[], []], 'the answer moves in')
    for (let waited = 1_500; waited < SETTLED_MS + 3_000; waited += 500) await after(500)
    const isCancelShown = document.querySelector('[data-motion="i5"] .undo:not(.spent)') !== null
    assert.equal(isCancelShown, false, 'the answer keeps its Cancel once it was sent')
    assert.equal(isDrawn('i5'), true, 'the answer leaves before the agent took it')
  }, context)
})
