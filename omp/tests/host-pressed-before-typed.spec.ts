import { afterEach, beforeEach, expect, test } from 'bun:test'

import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { call, deps, endAgent, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const ANSWER = 'Re "Use Node or Python?": Node'

async function askedInbox() {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await endAgent('Plan written. Which runtime?')
  await settle()
  const id = state().ledger.items[0]?.id
  if (id === undefined) throw new Error('no question')
  const answer = () => inbox.press(makeCtx(), { action: 'answer', id, option: 'Node' }, NO_HOLDS)
  const endCancelWait = async () => {
    w.clock += 5000
    for (const timer of w.timers.splice(0)) timer.fn()
    await settle()
  }

  return { id, answer, endCancelWait }
}

test('an answer still waiting for Cancel goes beside the message typed after it', async () => {
  const { id, answer, endCancelWait } = await askedInbox()
  await answer()

  await call('input', { source: 'interactive', text: 'stop, use neither' })
  const typed = await prompt('stop, use neither')
  await endCancelWait()

  expect(typed?.message?.content).toContain(ANSWER)
  expect(w.sent).toEqual([])
  expect(state().lastActions[id]?.delivery?.state).toBe('arrived')
})

test('an answer pressed before a message typed during a run waits for that message past the end of Cancel', async () => {
  const { answer, endCancelWait } = await askedInbox()
  await prompt('Write the README too')
  await call('agent_start', {})
  await answer()

  w.clock += 100
  await call('input', { source: 'interactive', text: 'stop, use neither' })
  await endCancelWait()
  expect(w.sent).toEqual([])

  const typed = await prompt('stop, use neither')
  expect(typed?.message?.content).toContain(ANSWER)
  expect(w.sent).toEqual([])
})
