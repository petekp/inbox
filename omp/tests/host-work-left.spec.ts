import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const NOTHING_COMING = { queued: 0, delivering: false }

async function workLeftAfter(running: { command?: string }[], delivery = NOTHING_COMING) {
  createInbox(pi(), deps())
  await prompt('Start the app')
  await call('agent_start', { type: 'agent_start' })
  const ctx = { ...Object(makeCtx()), getAsyncJobSnapshot: () => ({ running, delivery }) }
  await endAgent('The app is up.', { willContinue: true, awaitingAsyncWork: true }, ctx)
  await settle()

  return state().presence.workLeftIn ?? null
}

test('a turn that leaves only a dev server running leaves no work', async () => {
  expect(await workLeftAfter([{ command: 'npm run dev' }])).toBeNull()
})

test.each([
  ['a test run beside the server', [{ command: 'npm run dev' }, { command: 'npm test' }], NOTHING_COMING],
  ['a subagent, which has no command', [{ command: 'npm run dev' }, {}], NOTHING_COMING],
  ['a result omp has yet to give the agent', [{ command: 'npm run dev' }], { queued: 1, delivering: false }],
  ['a result omp is giving the agent', [{ command: 'npm run dev' }], { queued: 0, delivering: true }],
])('a turn that leaves %s leaves work', async (_, running, delivery) => {
  expect(await workLeftAfter(running, delivery)).toBe(1)
})
