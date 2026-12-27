import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readState } from '../src/state'
import { queueCalls, setup } from './server-fixtures'

test('the server saves the words a page keeps to the thread they were typed in, sends nothing, and gives them to the next page', async () => {
  const { dir, calls, call } = await setup(0, () => 100)
  const draft = { text: 'Ship it on Monday', since: 50 }
  const press = { action: 'keep-typed', rows: { i1: { draft, sent: null } } }
  const reply = await call('inbox_press', { press, thread: 's1' }, { thread_id: 's2' })
  assert.notEqual((reply.result as { isError?: boolean }).isError, true)
  assert.deepEqual((await readState(dir, 's1')).typed, { drafts: { i1: draft }, sent: {} })
  assert.equal((await readState(dir, 's2')).typed, null)

  const viewed = await call('inbox_view', {}, { thread_id: 's1' })
  const { source } = viewed.result.structuredContent as unknown as { source: { session: { typed: unknown } } }
  assert.deepEqual(source.session.typed, { drafts: { i1: draft }, sent: {} })
  assert.deepEqual(queueCalls(calls), [])

  const bad = { action: 'keep-typed', rows: { i1: { draft: 'words', sent: null } } }
  const refused = await call('inbox_press', { press: bad, thread: 's1' }, { thread_id: 's1' })
  assert.equal((refused.result as { isError?: boolean }).isError, true)
  assert.deepEqual((await readState(dir, 's1')).typed, { drafts: { i1: draft }, sent: {} })
})
