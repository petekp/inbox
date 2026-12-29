import assert from 'node:assert/strict'
import { test } from 'node:test'

import { withQueueNotConfirmed } from '../../core/runtime/message-moves'
import { withUnconfirmed } from '../../core/view/press-reducer'
import { NO_HOLDS } from '../../core/view/timing'
import { notePrompt, viewOf } from '../src/core'
import { makeServer } from '../src/server'
import { SETTLE_WINDOW_MS } from '../src/settle'
import { readState, updateState } from '../src/state'
import { ANSWER, blockSessionWrites, pollTab, setup } from './server-fixtures'

test('an accepted queue survives a failed final state write as an unconfirmed press', async t => {
  const { dir } = await setup(0)
  let accepted = false
  let at = 100
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => at,
    exec: async args => {
      if (args[1] === 'queue') {
        accepted = true
        blockSessionWrites(t, dir)
        return { code: 0, stdout: 'Queued message q1\n', stderr: '' }
      }
      return { code: 1, stdout: '', stderr: '' }
    },
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
  })
  const reply = (await handle({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'inbox_press', arguments: ANSWER, _meta: { thread_id: 's1' } },
  })) as { result: { content: { text: string }[]; structuredContent: { error: string | null } } }
  assert.equal(accepted, false)
  assert.equal(reply.result.structuredContent.error, null)
  at += SETTLE_WINDOW_MS
  const refreshed = await handle({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name: 'inbox_view', arguments: {}, _meta: { thread_id: 's1' } },
  })
  const s = await readState(dir, 's1')

  assert.equal(accepted, true)
  const error = refreshed?.result as { isError: boolean; content: { text: string }[] }
  assert.equal(error.isError, true)
  assert.equal(error.content[0]?.text, 'Failed: The session could not be saved.')
  assert.equal(s.ledger.closed[0]?.id, 'i1')
  assert.equal(s.lastActions.i1?.delivery?.state, 'unconfirmed')
  assert.equal(s.sent[0]?.phase, 'attempting')
  assert.equal(s.sent[0]?.text, 'Re "Ship it?": Yes')
})

test('a press repeated after one whose send was lost reads queued, and one arrival settles both', async () => {
  const { dir } = await setup(0)
  let queues = 0
  const handle = makeServer({
    comparePage: '/plugin/dist/compare-page.html',
    dir,
    now: () => 100,
    exec: async args =>
      args[1] === 'queue' && queues++ === 0
        ? { code: 1, stdout: '', stderr: 'outcome unknown' }
        : { code: 0, stdout: 'Queued message q2\n', stderr: '' },
    tabHtml: '<html></html>',
    fallbackCli: async () => 'codex',
  })
  const explain = () =>
    handle({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'inbox_press',
        arguments: { press: { action: 'explain', id: 'i1' }, thread: 's1' },
        _meta: { thread_id: 's1' },
      },
    })
  await explain()
  await explain()
  const s = await readState(dir, 's1')
  assert.deepEqual(
    s.sent.map(x => x.phase),
    ['uncertain', 'accepted'],
  )
  assert.equal(s.lastActions.i1?.delivery?.state, 'queued')

  const afterFirst = notePrompt(s, s.sent[0]!.text, 200).state
  assert.equal(afterFirst.sent.length, 0)
  assert.equal(afterFirst.lastActions.i1?.delivery?.state, 'arrived')
  assert.deepEqual(afterFirst.turn.press, { id: 'i1', action: 'explain' })
})

test('same-millisecond identical sends on different rows acknowledge only their own delivery', async () => {
  const { dir, call } = await setup(0, () => 100)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, items: [...s.ledger.items, { ...s.ledger.items[0]!, id: 'i2' }] },
  }))
  for (const id of ['i1', 'i2'])
    await call('inbox_press', { press: { action: 'explain', id }, thread: 's1' }, { thread_id: 's1' })
  const queued = await readState(dir, 's1')
  assert.equal(queued.sent[0]!.text, queued.sent[1]!.text)
  const first = notePrompt(queued, queued.sent[0]!.text, 110).state
  assert.equal(first.lastActions.i1?.delivery?.state, 'arrived')
  assert.equal(first.lastActions.i2?.delivery?.state, 'queued')
  const second = notePrompt(first, first.sent[0]!.text, 120).state
  assert.equal(second.lastActions.i2?.delivery?.state, 'arrived')
})

test('a Fix lost after an identical one arrived keeps its finding listed with Fix on offer', async () => {
  let at = 100
  const { dir, call } = await setup(0, () => at)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: {
      ...s.ledger,
      findings: [
        { id: 'f1', kind: 'issue', title: 'Retry loop spins', detail: 'No delay.', path: null, at: 1 },
        { id: 'f2', kind: 'issue', title: 'Retry loop spins', detail: 'No delay.', path: null, at: 2 },
      ],
    },
  }))
  await call('inbox_press', { press: { action: 'address', id: 'f1' }, thread: 's1' }, { thread_id: 's1' })
  at = 200
  await call('inbox_press', { press: { action: 'address', id: 'f2' }, thread: 's1' }, { thread_id: 's1' })
  at = 200 + SETTLE_WINDOW_MS
  await pollTab(call)
  const queued = await readState(dir, 's1')
  assert.equal(queued.sent[0]!.text, queued.sent[1]!.text)
  const first = notePrompt(queued, queued.sent[0]!.text, 210).state
  assert.equal(first.lastActions.f1?.delivery?.state, 'arrived')
  assert.equal(first.lastActions.f2?.delivery?.state, 'queued')
  const lost = withQueueNotConfirmed(first)
  for (const now of [210, 210 + SETTLE_WINDOW_MS + 1]) {
    const row = viewOf(lost, now, { ...NO_HOLDS, shownSince: 100 }).findings.rows.find(r => r.id === 'f2')
    assert.deepEqual(row?.feedback, { is: 'unconfirmed', label: 'Not confirmed: Address', at: 200 })
    assert.ok(row?.actions.some(action => action.label === 'Fix'))
  }
})

test('an answered question an earlier build left unconfirmed stays settled with that delivery while the tab shows it, and leaves after its settle window', async () => {
  let at = 100
  const { dir, call } = await setup(0, () => at)
  await updateState(dir, 's1', s => ({
    ...s,
    ledger: { ...s.ledger, items: [...s.ledger.items, { ...s.ledger.items[0]!, id: 'i2' }] },
  }))
  for (const id of ['i1', 'i2']) {
    await call('inbox_press', { press: { action: 'answer', id, option: 'Yes' }, thread: 's1' }, { thread_id: 's1' })
    at += SETTLE_WINDOW_MS
    await pollTab(call)
  }
  const queued = await readState(dir, 's1')
  const first = { ...queued, lastActions: withUnconfirmed(queued.lastActions, queued.sent[1]!.text) }
  const later = viewOf(first, at + SETTLE_WINDOW_MS + 1)
  const shown = viewOf(first, at - 1, { ...NO_HOLDS, shownSince: 0 }).needsYou.questions.find(q => q.id === 'i2')
  assert.equal(shown?.state.is === 'settled' ? shown.state.delivery : null, 'unconfirmed')
  assert.equal(
    later.needsYou.questions.find(q => q.id === 'i2'),
    undefined,
  )
})
