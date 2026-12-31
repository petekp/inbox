import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import { inTab, item } from './tab-harness'

test('a row closed just before the tab is hidden shows its title at once and holds no move when the tab comes back', async context => {
  await inTab(async ({ window, state, settle, after }) => {
    let visibility = 'visible'
    Object.defineProperty(window.document, 'visibilityState', { get: () => visibility })
    const turn = async (to: 'visible' | 'hidden') => {
      visibility = to
      window.document.dispatchEvent(new window.Event('visibilitychange'))
      await settle()
    }
    state.ledger = { ...state.ledger, items: [item('i1', 'Check the build', 1), item('i2', 'Tag the release', 2)] }
    await import('../src/tab')
    const { drawnRows } = await import('../src/tab-state')
    await settle()
    await after(1_200)
    const rowOf = (id: string) => {
      const row = document.querySelector<HTMLElement>(`[data-motion="${id}"]`)
      if (!row) throw new Error(`the tab draws no row ${id}`)
      return row
    }
    const press = async (id: string) => {
      rowOf(id).querySelector<HTMLElement>('button.line')?.click()
      await settle()
    }
    const titleShown = (id: string) => {
      const title = rowOf(id).querySelector<HTMLElement>('.line > .text:not(.short)')
      if (!title) throw new Error(`row ${id} draws no title`)
      return getComputedStyle(title).opacity
    }
    const isOpen = (id: string) => rowOf(id).querySelector('.row.selected') !== null
    assert.ok(isOpen('i1'), 'the first row does not start open')

    for (const [closes, opens] of [
      ['i1', 'i2'],
      ['i2', 'i1'],
    ] as const) {
      await press(opens)
      await after(LEAVE_FADE_MS / 2)
      assert.equal(drawnRows.get(closes)?.track.state, 'closing', `${closes} is not closing`)
      await turn('hidden')
      await after(2_000)
      await turn('visible')
      assert.equal(drawnRows.get(closes)?.track.state, 'closed')
      assert.notEqual(titleShown(closes), '0', `the title of ${closes} is hidden after the tab comes back`)
      const held = [...rowOf(closes).getAnimations({ subtree: true }), ...rowOf(opens).getAnimations({ subtree: true })]
      assert.equal(held.length, 0, 'a move from before the tab was hidden still holds')
    }
  }, context)
})
