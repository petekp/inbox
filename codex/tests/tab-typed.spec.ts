import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import { inTab, item } from './tab-harness'

type Save = { rows: Record<string, { draft: { text: string } | null }>; thread: unknown }

test('a fresh page draws the saved words in Reply, and saves later ones a second after an edit and at once when it is hidden', async context => {
  await inTab(
    async ({ state, settle, after, answerPresses }) => {
      Reflect.set(window, '__inboxKept', null)
      state.ledger = { ...state.ledger, items: [item('i1', 'Check the build', 1), item('i2', 'Tag the release', 2)] }
      state.typed = { drafts: { i1: { text: 'Not before Monday', since: 1 } }, sent: {} }
      const saves: Save[] = []
      const post = window.parent.postMessage
      window.parent.postMessage = ((message: unknown, ...rest: []) => {
        const args = (message as { params?: { arguments?: { press?: { action?: string }; thread?: unknown } } }).params
          ?.arguments
        if (args?.press?.action === 'keep-typed') saves.push({ ...args.press, thread: args.thread } as Save)
        return Reflect.apply(post, window.parent, [message, ...rest])
      }) as typeof post

      await import('../src/tab')
      await settle()
      const { dispatch } = await import('../src/tab-ui')
      const { tabState } = await import('../src/tab-state')
      assert.equal(tabState.ui.typing, null)
      dispatch([{ type: 'open-field', id: 'i1' }])
      assert.equal(tabState.ui.drafts.i1?.text, 'Not before Monday')
      await after(TYPED_SAVE_MS + 20)
      assert.equal(saves.length, 0)

      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Not before Tue' }])
      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Not before Tuesday' }])
      assert.equal(saves.length, 0)
      await after(TYPED_SAVE_MS + 20)
      assert.deepEqual(
        saves.map(s => [s.thread, s.rows.i1?.draft?.text]),
        [['enter-wait', 'Not before Tuesday']],
      )
      answerPresses(null)
      await settle()

      dispatch([{ type: 'edit-draft', id: 'i1', text: '' }])
      window.dispatchEvent(new Event('pagehide'))
      assert.equal(saves.length, 2)
      assert.deepEqual(saves[1]?.rows, { i1: { draft: null, sent: null } })
    },
    context,
    { isPressHeld: true },
  )
})
