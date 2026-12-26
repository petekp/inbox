import { afterEach, beforeEach, expect, test } from 'bun:test'

import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('a queued answer reads unconfirmed once a new omp starts the session, since omp’s queue ended with the old one', async () => {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0].id
  await inbox.press(makeCtx(), { action: 'answer', id, option: 'Node' }, NO_HOLDS)
  w.clock += 5000
  w.timers.at(-1)?.fn()
  await settle()
  expect(state().lastActions[id].delivery.state).toBe('queued')

  w.handlers = new Map()
  createInbox(pi(), deps())
  await call('session_start', { type: 'session_start' })
  await settle()

  expect(state().lastActions[id].delivery.state).toBe('unconfirmed')
  expect(state().sent.map((x: { phase: string }) => x.phase)).toEqual(['uncertain'])
})
