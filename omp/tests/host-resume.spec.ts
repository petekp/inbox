import { afterEach, beforeEach, expect, test } from 'bun:test'

import { isResumeRequested } from '../../core/view/banners'
import { NO_HOLDS } from '../../core/view/timing'
import { createInbox } from '../src/host'
import { call, deps, endWorld, makeCtx, pi, prompt, settle, startWorld, state, w } from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

const RESUME = { action: 'resume', id: 'session' } as const

async function stoppedInbox() {
  const inbox = createInbox(pi(), deps())
  await prompt('Add a greeting CLI')
  await call('agent_end', {
    type: 'agent_end',
    messages: [{ role: 'assistant', content: [], stopReason: 'error', errorStatus: 529, errorMessage: 'Overloaded' }],
  })
  await settle()
  w.isIdle = true

  return inbox
}

test('Resume sends Continue to the agent and saves the press, which every look reads', async () => {
  const inbox = await stoppedInbox()
  await inbox.resume(makeCtx(), NO_HOLDS)
  expect(w.sent).toEqual([{ text: 'Continue', options: undefined }])
  expect(isResumeRequested(state())).toBe(true)
  expect(state().lastActions.session).toMatchObject({ action: 'resume' })
})

test('while Resume is still sending, the session reads it as sent, so a Resume pressed in another look sends nothing', async () => {
  const inbox = await stoppedInbox()
  let release = () => {}
  let sendStarted = () => {}
  const sending = new Promise<void>(resolve => (sendStarted = resolve))
  w.sendAnswer = () => {
    sendStarted()
    return new Promise<void>(resolve => (release = resolve))
  }
  const resuming = inbox.resume(makeCtx(), NO_HOLDS)
  await sending
  expect(isResumeRequested(state())).toBe(true)

  const again = await inbox.press(makeCtx(), RESUME, NO_HOLDS)
  expect(again.note).toBe('stale')
  expect(w.sent).toHaveLength(1)
  release()
  await resuming
})
