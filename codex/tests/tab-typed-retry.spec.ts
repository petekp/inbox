import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TYPED_SAVE_MS } from '../../core/view/typed-words'
import { inTab, item } from './tab-harness'

type Rows = Record<string, { draft: { text: string } | null }>
type Request = { id?: number; params?: { arguments?: { press?: { action?: string; rows?: Rows } } } }

test('words whose save fails while a later save is out are saved again with the next one', async context => {
  await inTab(
    async ({ window: page, state, settle, after }) => {
      Reflect.set(window, '__inboxKept', null)
      state.ledger = { ...state.ledger, items: [item('i1', 'Check the build', 1), item('i2', 'Tag the release', 2)] }
      const saves: { id: number | undefined; rows: Rows }[] = []
      const post = window.parent.postMessage
      window.parent.postMessage = ((message: Request, ...rest: []) => {
        const press = message.params?.arguments?.press
        if (press?.action !== 'keep-typed') return Reflect.apply(post, window.parent, [message, ...rest])
        saves.push({ id: message.id, rows: press.rows ?? {} })
      }) as typeof post
      const answer = async (id: number | undefined, result: object) => {
        page.dispatchEvent(new page.MessageEvent('message', { data: { jsonrpc: '2.0', id, result } }))
        await settle()
      }

      await import('../src/tab')
      await settle()
      const { dispatch } = await import('../src/tab-ui')
      dispatch([{ type: 'open-field', id: 'i1' }])
      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Not before Monday' }])
      await after(TYPED_SAVE_MS + 20)
      dispatch([{ type: 'edit-draft', id: 'i2', text: 'Ship it' }])
      await after(TYPED_SAVE_MS + 20)
      assert.deepEqual(
        saves.map(s => Object.keys(s.rows)),
        [['i1'], ['i2']],
      )
      await answer(saves[0]?.id, { isError: true, content: [{ text: 'busy' }] })

      dispatch([{ type: 'edit-draft', id: 'i2', text: 'Ship it now' }])
      await after(TYPED_SAVE_MS + 20)
      const last = saves.at(-1)?.rows
      assert.equal(last?.i1?.draft?.text, 'Not before Monday')
      assert.equal(last?.i2?.draft?.text, 'Ship it now')
      await answer(saves[2]?.id, { structuredContent: { isSaved: true } })
      await answer(saves[1]?.id, { isError: true, content: [{ text: 'busy' }] })
      dispatch([{ type: 'edit-draft', id: 'i1', text: 'Try Friday' }])
      await settle()
      assert.deepEqual(Object.keys(saves.at(-1)?.rows ?? {}), ['i1'])
    },
    context,
    { isPressHeld: true },
  )
})
