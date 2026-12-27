import { afterEach, beforeEach, expect, test } from 'bun:test'

import { createInbox } from '../src/host'
import {
  call,
  deps,
  endAgent,
  endWorld,
  makeCtx,
  pi,
  prompt,
  record,
  settle,
  startWorld,
  state,
  w,
} from './host-harness'

beforeEach(startWorld)
afterEach(endWorld)

test('/clear drops an in-flight Status call and an in-flight catch-up from the cleared conversation', async () => {
  let onStatusStarted!: () => void
  const statusStarted = new Promise<void>(resolve => (onStatusStarted = resolve))
  let releaseStatus!: () => void
  const statusHeld = new Promise<void>(resolve => (releaseStatus = resolve))
  const baseDeps = deps()
  let catchUpStarted = false
  let onCatchUpStarted!: () => void
  const catchUpReady = new Promise<void>(resolve => (onCatchUpStarted = resolve))
  let releaseCatchUp!: () => void
  const catchUpHeld = new Promise<void>(resolve => (releaseCatchUp = resolve))
  createInbox(pi(), {
    ...baseDeps,
    complete: async (model, context, options) => {
      if (context.systemPrompt?.some((p: string) => p.includes('HEAD:'))) {
        onStatusStarted()
        await statusHeld
      }
      if (
        !catchUpStarted &&
        String((context.messages?.[0] as { content?: unknown })?.content ?? '').includes('Earlier request')
      ) {
        catchUpStarted = true
        onCatchUpStarted()
        await catchUpHeld
      }
      return baseDeps.complete(model, context, options)
    },
  })
  w.statusReply = 'HEAD: Old goal | Building old feature\nNEW: working | Old task | running'

  await prompt('Start old feature')
  await call('agent_start', { type: 'agent_start' })
  await endAgent('Started old feature.')
  await statusStarted

  await call('session_clear', { type: 'session_clear' })
  releaseStatus()
  await settle()

  expect(state().ledger.overview).toBeNull()
  expect(state().ledger.items).toEqual([])
  expect(state().presence.isUpdating).toBe(false)

  // Also test catch-up interrupted by /clear on an unseen session.
  w.branch = [
    { type: 'message', message: { role: 'user', content: 'Earlier request' } },
    { type: 'message', message: { role: 'assistant', content: [{ type: 'text', text: 'Should I proceed?' }] } },
  ]
  const ctx2 = makeCtx('s2')
  void call('session_start', { type: 'session_start' }, ctx2)
  await catchUpReady
  await call('session_clear', { type: 'session_clear' }, ctx2)
  releaseCatchUp()
  await settle()

  expect(state('s2').ledger.items).toEqual([])
  expect(state('s2').ledger.overview).toBeNull()
})

for (const event of ['session_branch', 'session_clear']) {
  test(`a panel discarded by ${event} closes even when the session id stays the same`, async () => {
    const inbox = createInbox(pi(), deps())
    const ctx = makeCtx()
    await call('session_start', { type: 'session_start' }, ctx)
    await prompt('before')
    const openedAt = w.clock
    await inbox.openPanel(ctx, openedAt)
    await settle()
    expect(state().shownSince).toBe(openedAt)
    await call(event, { type: event }, ctx)
    await settle()
    expect(state().shownSince).toBeNull()
    await record({ kind: 'task', ask: 'Check the new build' }, ctx)
    const next = await prompt('after', ctx)
    expect(next.message.content).toContain('/inbox panel is closed')
  })
}
