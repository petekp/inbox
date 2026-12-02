import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inTab, item } from './tab-harness'

test('a row that is opening keeps gliding without a wait when a read starts another row leaving', async context => {
  await inTab(async ({ state, moves, settle, after }) => {
    const items = [
      item('i1', 'First question here', 1),
      item('i2', 'Second question here', 2),
      item('i3', 'Third question here', 3),
    ]
    state.ledger = { ...state.ledger, items }
    await import('../src/tab')
    const { drawnRows } = await import('../src/tab-state')
    const { read } = await import('../src/tab-ui')
    const clickRow = (id: string) => document.querySelector<HTMLElement>(`[data-motion="${id}"] .line`)?.click()
    await settle()
    await read()
    await settle()
    await after(600)
    clickRow('i1')
    await settle()
    await after(1200)
    clickRow('i2')
    await settle()
    await after(250)
    assert.equal(drawnRows.get('i2')?.track.state, 'opening', 'the clicked row is not opening')

    moves.length = 0
    state.ledger = { ...state.ledger, items: items.slice(0, 2) }
    await read()
    await settle()
    assert.equal(drawnRows.get('i3')?.track.state, 'leaving', 'the row the read drops does not leave')
    const opening = moves.filter(m => m.key === 'i2')
    assert.ok(opening.length > 0, 'the opening row does not glide on')
    assert.deepEqual(
      opening.map(m => m.delay),
      opening.map(() => 0),
    )
  }, context)
})
