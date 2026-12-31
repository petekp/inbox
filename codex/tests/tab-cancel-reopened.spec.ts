import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pressOn } from '../../core/runtime/session-presses'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { inTab, item } from './tab-harness'

test('a reopened page draws a held answer at its first read, with the time Cancel has left, and keeps that time as the row folds', async context => {
  await inTab(async ({ state, settle, after }) => {
    Reflect.set(window, '__inboxKept', null)
    const ask = { ...item('i1', 'Ship it now?', 1), kind: 'question' as const, options: ['Yes', 'No'] }
    const pressed = pressOn(
      { ...state, ledger: { ...state.ledger, items: [ask, item('i2', 'Check the build', 2)] } },
      { id: 'i1', action: 'answer', option: 'Yes' },
      Date.now(),
      { settleWindowMs: SETTLE_WINDOW_MS, holds: { ...NO_HOLDS, shownSince: 0 } },
      { comparePage: '', compareInBackground: false },
    )
    if ('stale' in pressed) throw new Error('the answer did not apply')
    Object.assign(state, { ledger: pressed.ledger, lastActions: pressed.lasts })
    await after(1_500)
    const timeLeft = () => {
      const button = Array.from(document.querySelectorAll('.undo')).find(b => b.textContent?.includes('Cancel'))
      const line = button?.querySelector('.time-left') as HTMLElement | null | undefined
      return line ? SETTLED_MS + parseFloat(line.style.animationDelay) : button ? 0 : null
    }

    await import('../src/tab')
    await settle()
    assert.equal(timeLeft(), SETTLED_MS - 1_500)

    const { read } = await import('../src/tab-ui')
    await after(SETTLED_MS - 1_500 + 20)
    await read()
    await settle()
    assert.equal(document.querySelector('.undo')?.closest('[inert]') !== null, true, 'Cancel still takes presses')
    assert.equal(timeLeft(), SETTLED_MS - 1_500)
  }, context)
})
