import assert from 'node:assert/strict'
import { test } from 'node:test'
import { closeItem } from '../../core/domain/ledger-close'
import { inTab, item } from './tab-harness'

const isDrawn = (id: string) => document.querySelector(`[data-motion="${id}"]`) !== null

test('what changed while the Codex tab was hidden shows its final form in the first draw, and a later change moves', async context => {
  await inTab(async ({ window, state, settle, after, fades, moves }) => {
    let visibility = 'visible'
    Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
    const turn = async (to: 'visible' | 'hidden') => {
      visibility = to
      window.document.dispatchEvent(new window.Event('visibilitychange'))
      await settle()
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
  }, context)
})
