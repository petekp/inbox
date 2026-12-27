import assert from 'node:assert/strict'
import { test } from 'node:test'
import { inTab, item } from './tab-harness'

test('words typed before a Clear leave the open tab, and never reach a new question that reuses the id', async context => {
  await inTab(
    async ({ state, settle, after }) => {
      Reflect.set(window, '__inboxKept', null)
      state.ledger = { ...state.ledger, items: [item('i1', 'Which runtime?', 1)] }
      const saves: { draftGeneration?: number; rows: Record<string, { draft: { text: string } | null }> }[] = []
      const post = window.parent.postMessage
      window.parent.postMessage = ((message: unknown, ...rest: []) => {
        const press = (message as { params?: { arguments?: { press?: { action?: string } } } }).params?.arguments?.press
        if (press?.action === 'keep-typed') saves.push(press as unknown as (typeof saves)[number])
        return Reflect.apply(post, window.parent, [message, ...rest])
      }) as typeof post

      await import('../src/tab')
      await settle()
      const { dispatch } = await import('../src/tab-ui')
      const { tabState } = await import('../src/tab-state')
      const { keptOf, restoreState } = await import('../src/tab-swap')
      const { POLL_MS } = await import('../src/settle')
      dispatch([{ type: 'open-field', id: 'i1' }])
      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Old words' }])
      await settle()
      assert.equal(saves.at(-1)?.draftGeneration, 0)
      const keptBefore = keptOf(tabState.ui, false)

      state.draftGeneration = 1
      state.ledger = { ...state.ledger, items: [item('i1', 'Ship on Friday?', 5)] }
      await after(POLL_MS + 20)
      await settle()
      assert.equal(tabState.ui.typing, null)
      assert.deepEqual(tabState.ui.drafts, {})
      assert.equal(restoreState(keptBefore), false)
      assert.deepEqual(tabState.ui.drafts, {})

      dispatch([{ type: 'open-field', id: 'i1' }])
      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Yes' }])
      await settle()
      assert.equal(saves.at(-1)?.draftGeneration, 1)
      assert.equal(saves.at(-1)?.rows.i1?.draft?.text, 'Yes')
    },
    context,
    { isPressHeld: true },
  )
})
