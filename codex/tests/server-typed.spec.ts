import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readState } from '../src/state'
import { handleHook } from '../src/hook'
import { hookDeps, input, rolloutAt, tempDir } from './helpers'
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

test('a draft cannot be read or changed through a model call, or changed from the demo', async () => {
  const { call, dir } = await setup(0)
  const draft = { text: 'Ship on Monday', since: 50 }
  const tab = { thread_id: 's1' }
  const save = (value: typeof draft | null) => ({
    thread: 's1',
    press: { action: 'keep-typed', rows: { i1: { draft: value, sent: null } } },
  })
  await call('inbox_press', save(draft), tab)
  for (const turn of [{ session_id: 's1' }, { session_id: 's1', parent_thread_id: 'parent' }]) {
    const model = { ...tab, 'x-codex-turn-metadata': turn }
    const view = await call('inbox_view', {}, model)
    assert.doesNotMatch(JSON.stringify(view), /Ship on Monday/)
    await call('inbox_press', save(null), model)
  }
  await call('inbox_press', { ...save(null), demo: true }, tab)
  assert.deepEqual((await readState(dir, 's1')).typed?.drafts, { i1: draft })
})

test('a late save after Clear cannot restore an old draft on a new question with the same id', async () => {
  const { call, dir } = await setup(0)
  const tab = { thread_id: 's1' }
  const draft = { text: 'Old reply', since: 50 }
  const request = { thread: 's1', press: { action: 'keep-typed', rows: { i1: { draft, sent: null } } } }
  await call('inbox_press', request, tab)
  const transcript = rolloutAt(tempDir(), 's1')
  await handleHook(input('SessionStart', { source: 'clear', transcript_path: transcript }), hookDeps(dir))
  await call('record', { kind: 'question', ask: 'Which branch?', options: ['main', 'next'] }, tab)
  const state = await readState(dir, 's1')
  assert.equal(state.ledger.items[0]?.id, 'i1')
  assert.equal(state.ledger.items[0]?.ask, 'Which branch?')
  await call('inbox_press', request, tab)
  assert.equal((await readState(dir, 's1')).typed, null)
  const fresh = { text: 'New reply', since: 250 }
  const press = {
    action: 'keep-typed',
    draftGeneration: state.draftGeneration,
    rows: { i1: { draft: fresh, sent: null } },
  }
  await call('inbox_press', { thread: 's1', press }, tab)
  await call('inbox_press', request, tab)
  assert.deepEqual((await readState(dir, 's1')).typed?.drafts, { i1: fresh })
})

test('concurrent edits keep each row’s newest words, including a final erasure', async () => {
  const { call, dir, calls } = await setup(0)
  const write = (row: string, text: string | null) => {
    const draft = text === null ? null : { text, since: 90 }
    const press = { action: 'keep-typed', rows: { [row]: { draft, sent: null } } }
    return call('inbox_press', { press, thread: 's1' }, { thread_id: 's1' })
  }
  await Promise.all([write('i1', 'a'), write('goal', 'Keep it'), write('i1', 'ab'), write('i1', null)])
  assert.deepEqual((await readState(dir, 's1')).typed, { drafts: { goal: { text: 'Keep it', since: 90 } }, sent: {} })
  assert.deepEqual(queueCalls(calls), [])
})
