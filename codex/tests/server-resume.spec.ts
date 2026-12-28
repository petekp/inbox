import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CONTINUE_LABEL } from '../../core/view/steps-summary'
import { viewOf } from '../src/core'
import { readState, updateState } from '../src/state'
import { queueCalls, setup } from './server-fixtures'

const RESUME = { press: { action: 'resume', id: 'session' }, thread: 's1' }

async function stopped(queueCode: number, fallbackCli?: () => Promise<string>) {
  const server = await setup(queueCode, () => 1_000, fallbackCli)
  await updateState(server.dir, 's1', s => ({
    ...s,
    cliPath: fallbackCli ? null : s.cliPath,
    presence: { ...s.presence, turnsStarted: 1, activeTurn: { turn: 1, runner: null, at: 500, isLost: true } },
  }))
  const stopNow = async () => viewOf(await readState(server.dir, 's1'), 1_000).steps.stop

  return { ...server, stopNow }
}

test(`${CONTINUE_LABEL} queues Continue into a chat whose Codex crashed, once, and then reads as sent`, async () => {
  const { call, calls, stopNow } = await stopped(0)
  assert.equal((await stopNow())?.canContinue, true)

  const first = await call('inbox_press', RESUME, { thread_id: 's1' })
  await call('inbox_press', RESUME, { thread_id: 's1' })

  assert.equal(first.result.structuredContent.error, null)
  assert.deepEqual(queueCalls(calls), [['/apps/codex', 'queue', '--thread', 's1', '--message', 'Continue']])
  assert.equal((await stopNow())?.isContinueSent, true)
})

test(`${CONTINUE_LABEL} says why it was not sent with no Codex to run, and that it is unconfirmed when the queue command fails`, async () => {
  const unsent = await stopped(0, async () => {
    throw new Error('codex binary missing')
  })
  await unsent.call('inbox_press', RESUME, { thread_id: 's1' })
  assert.deepEqual(queueCalls(unsent.calls), [])
  assert.match((await unsent.stopNow())?.failure ?? '', /codex binary missing/)

  const unconfirmed = await stopped(1)
  await unconfirmed.call('inbox_press', RESUME, { thread_id: 's1' })
  assert.equal((await unconfirmed.stopNow())?.isUnconfirmed, true)
})
