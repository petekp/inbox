import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inTab, item } from './tab-harness'
import { closedOf } from './tab-fold-leave'

test('a row Reopen brings back from an open Closed fold grows in from no height at the press, before the server answers', async context => {
  await inTab(
    async ({ state, moves, settle, after }) => {
      const kept = item('i1', 'Check the build', 9)
      const reopened = item('i2', 'Tag the release', 5)
      state.ledger = { ...state.ledger, items: [kept], closed: [closedOf(reopened, 5)] }
      Object.assign(Reflect.get(window, '__inboxKept'), { unfolded: ['task'] })
      await import('../src/tab')
      const { drawnRows } = await import('../src/tab-state')
      const { read } = await import('../src/tab-ui')
      await settle()
      await read()
      await settle()
      await after(600)
      const line = document.querySelector<HTMLElement>('[data-motion="fold-line-i2"]')
      const reopen = Array.from(line?.querySelectorAll<HTMLElement>('button') ?? []).find(b =>
        b.textContent?.trim().startsWith('Reopen'),
      )
      if (!reopen) throw new Error('the Closed fold line draws no Reopen')
      const pressedAt = Date.now()
      moves.length = 0
      reopen.click()
      await settle()
      assert.equal(drawnRows.get('i2')?.track.state, 'entering', 'the reopened row does not grow in')
      const grow = moves.find(m => m.key === 'i2' && m.startsAt >= pressedAt)
      if (!grow) throw new Error(`the reopened row does not grow: ${JSON.stringify(moves.map(m => m.key))}`)
      assert.equal(grow.heights[0], 0, `the reopened row starts at ${grow.heights[0]} px`)
    },
    context,
    { isPressHeld: true },
  )
})
