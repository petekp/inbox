import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

type Job = { id: string; command?: string; timeoutDisabled?: boolean }

const NOTHING_COMING = { queued: 0, delivering: false }
const SERVER: Job = { id: 'bg_1', command: 'npm run dev', timeoutDisabled: true }

async function workLeftAfter(jobs: Job[], delivery = NOTHING_COMING) {
  createInbox(pi(), deps())
  await prompt('Start the app')
  await call('agent_start', { type: 'agent_start' })
  for (const { id, command, timeoutDisabled } of jobs) {
    const details = { async: { state: 'running', jobId: id, type: 'bash' }, timeoutDisabled }
    if (command) await call('tool_result', { toolName: 'bash', input: { command }, content: [], details })
  }
  const running = jobs.map(({ id, command }) => ({ id, command }))
  const ctx = { ...Object(makeCtx()), getAsyncJobSnapshot: () => ({ running, delivery }) }
  await endAgent('The app is up.', { willContinue: true, awaitingAsyncWork: true }, ctx)
  await settle()

  return state().presence.workLeftIn ?? null
}

test('a turn that leaves only a dev server with no deadline running leaves no work', async () => {
  expect(await workLeftAfter([SERVER])).toBeNull()
})

test.each([
  ['a server that omp stops at a deadline', [{ ...SERVER, timeoutDisabled: undefined }], NOTHING_COMING],
  ['a test run beside the server', [SERVER, { ...SERVER, id: 'bg_2', command: 'npm test' }], NOTHING_COMING],
  ['a subagent, which has no command', [SERVER, { id: 'bg_2' }], NOTHING_COMING],
  ['a result omp has yet to give the agent', [SERVER], { queued: 1, delivering: false }],
  ['a result omp is giving the agent', [SERVER], { queued: 0, delivering: true }],
])('a turn that leaves %s leaves work', async (_, running, delivery) => {
  expect(await workLeftAfter(running, delivery)).toBe(1)
})
