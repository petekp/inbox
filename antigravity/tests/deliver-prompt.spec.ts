import { afterEach, expect, test } from 'bun:test'

import type { PromptReading } from '../src/terminal-status'
import { afterReplyThenIdle, deliveryClock, harness, stopDeliveries, wait } from './deliver-harness'
import type { Conversations } from './deliver-harness'

afterEach(stopDeliveries)

const UNREADABLE: Conversations[] = [
  { open: null, recheckMs: 10 },
  { open: [], recheckMs: 10 },
  { open: ['root'], canWatch: false, recheckMs: 10 },
]

for (const c of UNREADABLE) {
  test(`with locks unread as ${JSON.stringify(c)}, a press no reply put in doubt goes`, async () => {
    const h = harness([0], 1000, 'hc', c)
    const outcome = h.press('d1', 'answer')
    await h.sent
    await h.arrived('d1')
    expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
    expect(h.calls.map(call => call[3])).toEqual(['answer'])
  })

  test(`with locks unread as ${JSON.stringify(c)}, a press after a reply waits until a hook names the conversation`, async () => {
    const h = harness([0], 1000, 'hc', c)
    await h.save(afterReplyThenIdle)
    const outcome = h.press('d1', 'answer')
    await wait(30)
    expect(h.calls).toEqual([])
    await h.save(s => ({ ...s, conversationUnknownSince: null }))
    await h.sent
    await h.arrived('d1')
    expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
    expect(h.calls.map(call => call[3])).toEqual(['answer'])
  })
}

const until = async (isDone: () => boolean) => {
  for (let tries = 0; !isDone() && tries < 200; tries++) await wait(5)
}

const NO_FOOTER: PromptReading = { is: 'unrecognized', why: "the inbox could not find agy's prompt footer on screen" }

test('a prompt that stays unrecognized refuses the answer with why, and nothing is typed', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 5, prompt: NO_FOOTER, unrecognizedPromptMs: 40 }
  const h = harness([0], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  expect(await h.settled(outcome)).toBe('pending')
  expect(await outcome).toEqual({ state: 'rejected', reason: NO_FOOTER.why })
  expect(h.calls).toEqual([])
  expect(h.state().held).toEqual([])
})

test('a prompt recognized again within the wait sends the answer', async () => {
  const advance = deliveryClock()
  const c: Conversations = { open: ['root'], recheckMs: 5, prompt: NO_FOOTER, unrecognizedPromptMs: 200 }
  const h = harness([0], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  await advance(20)
  expect(h.calls).toEqual([])
  c.prompt = { is: 'empty' }
  await advance(5)
  expect(h.calls.map(call => call[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('a draft never counts toward the refusal, however long it stays', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 5, draft: true, unrecognizedPromptMs: 20 }
  const h = harness([0], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  await wait(60)
  expect(await h.settled(outcome)).toBe('pending')
  expect(h.calls).toEqual([])
  c.draft = false
  await h.sent
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('an unrecognized screen during a send leaves it running, where a draft stops it', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 5 }
  const h = harness(['until-aborted'], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  await h.sent
  c.prompt = NO_FOOTER
  await wait(25)
  expect(h.aborted).toEqual([])
  c.prompt = { is: 'draft' }
  await until(() => h.aborted.length > 0)
  expect(h.aborted).toEqual(['answer'])
  expect(await h.settled(outcome)).toBe('pending')
})

test('a forced send stops once a dialog or a review opens, where a plain send leaves that to hc', async () => {
  for (const state of ['plan-review', 'done'] as const) {
    const c: Conversations = { open: ['root'], recheckMs: 5 }
    const h = harness(['until-aborted'], 1000, 'hc', c)
    await h.save(s => ({ ...s, terminal: { status: { reading: { state }, changedAt: 1 }, foregroundPid: 1 } }))
    const outcome = h.press('d1', 'answer')
    await h.sent
    c.prompt = { is: 'wait' }
    await wait(40)
    expect(h.aborted).toHaveLength(state === 'plan-review' ? 1 : 0)
    expect(await h.settled(outcome)).toBe('pending')
  }
})

test('a turn restarts the unrecognized-prompt window, so one bad read after it refuses nothing', async () => {
  const advance = deliveryClock()
  const c: Conversations = { open: ['root'], recheckMs: 5, prompt: NO_FOOTER, unrecognizedPromptMs: 40 }
  const h = harness([0], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  await advance(15)
  await h.save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  await advance(60)
  await h.turnEnded()
  await advance(10)
  const pending = h.settled(outcome)
  await advance(5)
  expect(await pending).toBe('pending')
  c.prompt = { is: 'empty' }
  await advance(5)
  expect(h.calls.map(call => call[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('answers held behind one unrecognized screen are all refused with why, and nothing is typed', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 5, prompt: NO_FOOTER, unrecognizedPromptMs: 40 }
  const h = harness([0, 0], 1000, 'hc', c)
  const first = h.press('d1', 'first')
  const second = h.press('d2', 'second')
  const refused = { state: 'rejected' as const, reason: NO_FOOTER.why }
  expect(await first).toEqual(refused)
  expect(await h.settled(second)).toEqual(refused)
  expect(h.calls).toEqual([])
  expect(h.state().held).toEqual([])
})

test('a draft cleared after the locks confirm the conversation sends at the next recheck, not after the longer reread wait', async () => {
  const advance = deliveryClock()
  const c: Conversations = { open: null, recheckMs: 20, draft: true }
  const h = harness([0], 1000, 'hc', c)
  await h.save(afterReplyThenIdle)
  const outcome = h.press('d1', 'answer')
  for (let saves = 0; saves < 4; saves++) await h.save(s => ({ ...s }))
  await advance(30)
  await h.save(s => ({ ...s, conversationUnknownSince: null }))
  await advance(5)
  c.draft = false
  await advance(80)
  expect(h.calls.map(call => call[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})
