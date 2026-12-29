import { afterEach, expect, test } from 'bun:test'

import { HC_BLOCKED_EXIT, LEFT_REASON } from '../src/deliver'
import { withTerminalStatus } from '../src/session'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'
import { refusedUnread, unreadIds } from '../src/unread'
import { afterReplyThenIdle, deliveryClock, harness, stopDeliveries, wait } from './deliver-harness'
import type { Conversations } from './deliver-harness'

afterEach(stopDeliveries)

test('an idle agy gets the exact text through plain hc send, and the press resolves once its prompt arrives', async () => {
  const h = harness([0])
  const text = 'Re "Use Node or Python?": Node\nwith a second line'
  const outcome = h.press('d1', text)
  expect(await h.settled(outcome)).toBe('pending')
  expect(h.calls).toEqual([['hc', 'send', 't31', text]])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  expect(h.state().held).toEqual([])
})

test('a save notification between a successful send and the arrival wait cannot reject the message', async () => {
  const h = harness([0], 1000, 'hc', { open: ['root'], notifyBeforeReturn: true })
  const outcome = h.press('d1', 'answer')
  await h.sent
  expect(await h.settled(outcome)).toBe('pending')
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls).toEqual([['hc', 'send', 't31', 'answer']])
})

test('a failed save after paste never types the message a second time', async () => {
  const h = harness([0], 1000, 'hc', { open: ['root'], failRemoval: true })
  expect(await h.press('d1', 'answer')).toMatchObject({ state: 'unconfirmed' })
  await h.save(s => s)
  expect(h.calls).toEqual([['hc', 'send', 't31', 'answer']])
  expect(h.state().held).toEqual([])
})

test('messages pressed while a turn runs wait, then go one per turn, each after the last one arrived', async () => {
  const h = harness([0, 0])
  await h.save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  const first = h.press('d1', 'first')
  const second = h.press('d2', 'second')
  await h.settled(first)
  expect(h.calls).toEqual([])
  expect(h.state().held.map(m => m.text)).toEqual(['first', 'second'])
  await h.turnEnded()
  expect(h.calls).toEqual([['hc', 'send', 't31', 'first']])
  await h.arrived('d1')
  expect(await first).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls.length).toBe(1)
  await h.turnEnded()
  expect(h.calls).toEqual([
    ['hc', 'send', 't31', 'first'],
    ['hc', 'send', 't31', 'second'],
  ])
  await h.arrived('d2')
  expect(await second).toEqual({ state: 'accepted', queuedId: null })
})

test('an open dialog holds the message, and a send the terminal refused waits for the dialog to close', async () => {
  const h = harness([HC_BLOCKED_EXIT, 0])
  const outcome = h.press('d1', 'answer')
  await h.settled(outcome)
  expect(h.state().held).toEqual([{ text: 'answer', deliveryId: 'd1', waitsFor: 'dialog', blockedAt: 0 }])
  await h.save(s => s)
  expect(h.calls.length).toBe(1)
  await h.save(s => ({ ...s, openDialog: { kind: 'permission', text: 'npm test', since: 1 } }))
  await h.save(
    s =>
      ({
        ...s,
        openDialog: null,
        terminal: {
          status: { reading: { state: 'blocked', dialog: { kind: 'auth' } }, changedAt: 1001 },
          foregroundPid: 1,
        },
      }) as AgyState,
  )
  expect(h.calls.length).toBe(1)
  await h.save(s => ({ ...s, terminal: { status: { reading: { state: 'idle' }, changedAt: 1002 }, foregroundPid: 1 } }))
  expect(h.calls.length).toBe(2)
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('an answer goes out past the blocked status of a waiting plan', async () => {
  const h = harness([0])
  const terminal = { status: { reading: { state: 'plan-review' as const }, changedAt: 1 }, foregroundPid: 1 }
  await h.save(s => ({ ...s, terminal }))
  const outcome = h.press('d1', 'Re "Approve the plan?": Yes')
  await h.settled(outcome)
  expect(h.calls).toEqual([['hc', 'send', '--force', 't31', 'Re "Approve the plan?": Yes']])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('a failed send says why and lets the next message go, leaving its sent record for the press to settle', async () => {
  const h = harness([2, 0])
  const failed = h.press('d1', 'answer')
  const next = h.press('d2', 'later')
  expect(await failed).toEqual({ state: 'rejected', reason: 'hc send exited 2: no terminal t31' })
  await h.settled(next)
  expect(h.state().sent.map(s => s.deliveryId)).toEqual(['d1', 'd2'])
  expect(h.state().held).toEqual([])
  expect(h.calls.map(c => c[3])).toEqual(['answer', 'later'])
  await h.arrived('d2')
  expect(await next).toEqual({ state: 'accepted', queuedId: null })
})

test('a sent message whose prompt never reaches the hooks reads unconfirmed, and the next one then goes', async () => {
  const h = harness([0, 0], 10)
  const lost = h.press('d1', 'lost')
  const next = h.press('d2', 'next')
  expect(await lost).toEqual({ state: 'unconfirmed', reason: 'agy did not show the message starting a turn' })
  await h.settled(next)
  expect(h.calls.map(c => c[3])).toEqual(['lost', 'next'])
})

test('a message is refused without typing when no hc runs', async () => {
  const h = harness([0], 1000, null)
  expect(await h.press('d1', 'answer')).toEqual({ state: 'rejected', reason: 'hc was not found' })
  expect(h.calls).toEqual([])
})

test("a refused send waits for a status newer on Herdr's clock, whatever the server's clock reads", async () => {
  const h = harness([HC_BLOCKED_EXIT, 0])
  await h.save(s => ({ ...s, terminal: { status: { reading: { state: 'idle' }, changedAt: 10 }, foregroundPid: 1 } }))
  const outcome = h.press('d1', 'answer')
  await h.settled(outcome)
  expect(h.state().held[0]?.blockedAt).toBe(10)
  await h.save(s => s)
  expect(h.calls.length).toBe(1)
  await h.save(s => ({ ...s, terminal: { status: { reading: { state: 'idle' }, changedAt: 11 }, foregroundPid: 1 } }))
  expect(h.calls.length).toBe(2)
})

test('a held message no press in this process waits on is refused, and the next one goes', async () => {
  const h = harness([0])
  await h.save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  await h.save(s => ({ ...s, held: [{ text: 'before restart', deliveryId: 'd0', waitsFor: 'turn' }] }))
  const next = h.press('d1', 'after restart')
  await h.turnEnded()
  expect(h.refused).toEqual([['d0']])
  expect(h.calls.map(c => c[3])).toEqual(['after restart'])
  await h.arrived('d1')
  expect(await next).toEqual({ state: 'accepted', queuedId: null })
})

test('a message held when the session ends is refused, and nothing is typed into the next session', async () => {
  const h = harness([0])
  await h.save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  const held = h.press('d1', 'too late')
  await h.sessionEnded()
  expect(await held).toEqual({ state: 'rejected', reason: 'left the conversation before the agent read it' })
  expect(h.calls).toEqual([])
  expect(await h.press('d2', 'after end')).toEqual({
    state: 'rejected',
    reason: 'left the conversation before the agent read it',
  })
})

test('a press after the terminal goes from a reply to idle, as /clear does, waits until a hook names the conversation', async () => {
  const AGY_PID = 1
  const shows = (state: 'done' | 'idle', changedAt: number) => (s: AgyState) =>
    withTerminalStatus(
      s,
      { reading: { state }, changedAt },
      { now: changedAt, agyPid: AGY_PID, foregroundPid: AGY_PID },
    )
  const h = harness([0])
  await h.save(shows('done', 1000))
  await h.save(shows('idle', 1001))
  const held = h.press('d1', 'into which conversation')
  expect(await h.settled(held)).toBe('pending')
  expect(h.calls).toEqual([])
  await h.sessionEnded()
  expect(await held).toEqual({ state: 'rejected', reason: 'left the conversation before the agent read it' })
  expect(h.calls).toEqual([])
})

test('a press after a reply goes once the lock read settles while agy holds the session conversation, as after a cleared draft', async () => {
  const advance = deliveryClock()
  const h = harness([0], 1000, 'hc', { open: ['root'], lockSettleMs: 20 })
  await h.save(afterReplyThenIdle)
  expect(h.state().conversationUnknownSince).toBe(1001)
  const outcome = h.press('d1', 'Re "Ship it?": Yes')
  await advance(10)
  expect(h.calls).toEqual([])
  await advance(10)
  expect(h.calls).toEqual([['hc', 'send', 't31', 'Re "Ship it?": Yes']])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('a press after a reply is never typed when /clear opens another conversation before the lock read settles', async () => {
  const advance = deliveryClock()
  const conversations: Conversations = { open: ['root'], lockSettleMs: 20 }
  const h = harness([0], 1000, 'hc', conversations)
  await h.save(afterReplyThenIdle)
  const held = h.press('d1', 'answer')
  await advance(10)
  expect(h.state().held.map(m => m.text)).toEqual(['answer'])
  conversations.open = ['new']
  await advance(10)
  expect(h.state().held).toEqual([])
  expect(await held).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.calls).toEqual([])
})

test('an answer held behind a draft reads Not sent once /clear opens another conversation, before any hook', async () => {
  const c: Conversations = { open: ['root'], draft: true, recheckMs: 10, lockSettleMs: 20 }
  const h = harness([0], 1000, 'hc', c)
  await h.save(s => s)
  const held = h.press('d1', 'answer')
  await wait(15)
  expect(await h.settled(held)).toBe('pending')
  c.draft = false
  await wait(15)
  c.open = ['new']
  h.lockCreated('new')
  expect(await held).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.state().held).toEqual([])
  expect(h.state().endedAt).toBeNull()
  expect(await h.press('d2', 'after the switch')).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.calls).toEqual([])
})

test('an answer held while agy holds two conversations rereads them less often, and goes once only its own is open', async () => {
  const advance = deliveryClock()
  let reads = 0
  const conversations: Conversations = { open: ['root', 'new'], recheckMs: 10, onRead: () => void reads++ }
  const h = harness([0], 1000, 'hc', conversations)
  await h.save(afterReplyThenIdle)
  const outcome = h.press('d1', 'answer')
  await advance(100)
  expect(reads).toBeGreaterThan(1)
  expect(reads).toBeLessThan(6)
  expect(h.calls).toEqual([])
  conversations.open = ['root']
  await advance(200)
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('an answer held while two conversations are open waits through a failed lock read, and goes once only its own is open', async () => {
  for (const afterReply of [true, false]) {
    const conversations: Conversations = { open: ['root', 'new'], recheckMs: 10 }
    const h = harness([0], 1000, 'hc', conversations)
    if (afterReply) await h.save(afterReplyThenIdle)
    const outcome = h.press('d1', 'answer')
    await wait(5)
    conversations.open = null
    await wait(30)
    expect(h.calls).toEqual([])
    conversations.open = ['root']
    await Promise.race([h.sent, wait(300)])
    expect(h.calls.map(c => c[3])).toEqual(['answer'])
    await h.arrived('d1')
    expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  }
})

test('two open conversations hold the answer, rereading less often, while the locks cannot be watched', async () => {
  const advance = deliveryClock()
  let reads = 0
  const conversations: Conversations = {
    open: ['root', 'new'],
    canWatch: false,
    recheckMs: 10,
    onRead: () => void reads++,
  }
  const h = harness([0], 1000, 'hc', conversations)
  const outcome = h.press('d1', 'answer')
  await advance(100)
  expect(reads).toBeGreaterThan(1)
  expect(reads).toBeLessThan(6)
  expect(h.calls).toEqual([])
  conversations.open = ['root']
  await advance(200)
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('a press after a reply waits for a hook while the conversation cannot be watched', async () => {
  const h = harness([0], 1000, 'hc', { open: ['root'], canWatch: false })
  await h.save(afterReplyThenIdle)
  const held = h.press('d1', 'answer')
  expect(await h.settled(held)).toBe('pending')
  expect(h.calls).toEqual([])
  await h.sessionEnded()
})

test('a lock created while the conversations are read holds the message for another read', async () => {
  const advance = deliveryClock()
  const conversations: Conversations = { open: ['root'] }
  const h = harness([0], 1000, 'hc', conversations)
  let reads = 0
  conversations.onRead = () => {
    if (++reads > 1) return
    conversations.open = ['new']
    h.lockCreated('new')
  }
  const held = h.press('d1', 'answer')
  await advance(250)
  expect(reads).toBe(1)
  expect(h.state().held.map(m => m.text)).toEqual(['answer'])
  await advance(250)
  expect(reads).toBe(2)
  expect(await held).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.calls).toEqual([])
})

test('a conversation switch during a send never retries a possibly pasted message', async () => {
  const conversations: Conversations = { open: ['root'] }
  const h = harness(['until-aborted'], 1000, 'hc', conversations)
  const outcome = h.press('d1', 'answer')
  await h.sent
  conversations.open = ['new']
  h.lockCreated('new')
  expect(await h.settled(outcome)).toBe('pending')
  expect(h.aborted).toEqual(['answer'])
  conversations.open = ['root']
  h.lockCreated('root')
  await h.save(s => s)
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
})

test("another agy's lock cannot interrupt this conversation's send", async () => {
  const h = harness(['until-aborted'], 1000, 'hc', { open: ['root'] })
  const outcome = h.press('d1', 'answer')
  await h.sent
  h.lockCreated('elsewhere')
  await h.settled(outcome)
  expect(h.aborted).toEqual([])
  await h.sessionEnded()
  expect(await outcome).toEqual({ state: 'rejected', reason: LEFT_REASON })
})

test('saves during the wait for a cleared draft cannot bring the send forward', async () => {
  const conversations: Conversations = { open: ['root'], draft: true, recheckMs: 10, lockSettleMs: 100 }
  const h = harness([0], 1000, 'hc', conversations)
  const outcome = h.press('d1', 'answer')
  await wait(35)
  expect(h.calls).toEqual([])
  expect(h.state().held.map(m => m.text)).toEqual(['answer'])
  conversations.draft = false
  await h.save(s => s)
  await h.save(s => s)
  expect(h.calls).toEqual([])
  await h.sent
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('the original conversation must be the only one open before sending', async () => {
  const conversations: Conversations = { open: ['root', 'new'], recheckMs: 10 }
  const h = harness([0], 1000, 'hc', conversations)
  const outcome = h.press('d1', 'answer')
  await wait(22)
  expect(h.calls).toEqual([])
  conversations.open = ['root']
  await h.sent
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
})

test('a second draft started during the lock check keeps the answer queued', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 10 }
  const h = harness([0], 1000, 'hc', c)
  c.onRead = () => {
    c.draft = true
    c.onRead = undefined
  }
  const outcome = h.press('d1', 'answer')
  await wait(25)
  expect(h.calls).toEqual([])
  c.draft = false
  await h.sent
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
})

test('a new draft interrupts a waiting send without a second paste', async () => {
  const c: Conversations = { open: ['root'], recheckMs: 10 }
  const h = harness(['until-aborted'], 1000, 'hc', c)
  const outcome = h.press('d1', 'answer')
  await h.sent
  c.draft = true
  await wait(35)
  expect(h.aborted).toEqual(['answer'])
  c.draft = false
  await h.arrived('d1')
  expect(await outcome).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls.map(c => c[3])).toEqual(['answer'])
})

test('a session ending during a lock read prevents the send', async () => {
  const release = Promise.withResolvers<void>()
  const started = Promise.withResolvers<void>()
  const h = harness([0], 1000, 'hc', {
    open: ['root'],
    onRead: () => {
      started.resolve()
      return release.promise
    },
  })
  const outcome = h.press('d1', 'answer')
  await started.promise
  await h.sessionEnded()
  release.resolve()
  expect(await outcome).toEqual({ state: 'rejected', reason: LEFT_REASON })
  await h.save(s => s)
  expect(h.calls).toEqual([])
})

test('a session that ends while hc send waits aborts the send, and the press reads refused', async () => {
  const h = harness(['until-aborted'])
  const outcome = h.press('d1', 'waits on a draft')
  expect(await h.settled(outcome)).toBe('pending')
  await h.sessionEnded()
  expect(await outcome).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.aborted).toEqual(['waits on a draft'])
  expect(h.state().sent).toEqual([])
  expect(h.state().lastActions['row-d1']?.delivery).toMatchObject({ state: 'failed', reason: LEFT_REASON })
})

test('a session that ends before a sent message arrives refuses it at once', async () => {
  const h = harness([0], 60_000)
  const outcome = h.press('d1', 'typed')
  await h.sent
  expect(await h.settled(outcome)).toBe('pending')
  await h.sessionEnded()
  expect(await h.settled(outcome)).toEqual({ state: 'rejected', reason: LEFT_REASON })
  expect(h.state().sent).toEqual([])
  expect(h.state().lastActions['row-d1']?.delivery).toMatchObject({ state: 'failed', reason: LEFT_REASON })
})

test('stopping aborts the send in flight and settles nothing, leaving the refusal to the session end', async () => {
  const h = harness(['until-aborted'])
  const outcome = h.press('d1', 'waits on a draft')
  expect(await h.settled(outcome)).toBe('pending')
  h.delivery.stop()
  expect(await h.settled(outcome)).toBe('pending')
  expect(h.aborted).toEqual(['waits on a draft'])
  expect(h.state().held.map(m => m.deliveryId)).toEqual(['d1'])
})

test('refusing an earlier message leaves the newer answer on the same row alone', () => {
  const s = emptyAgyState('root')
  const older = { text: 'explain', press: null, at: 1, row: 'q1', queuedId: null, pressedAt: 1, deliveryId: 'd1' }
  const withAnswer: AgyState = {
    ...s,
    sent: [older],
    held: [{ text: 'explain', deliveryId: 'd1', waitsFor: 'turn' }],
    lastActions: {
      q1: { kind: 'mark', action: 'answer', text: 'MIT', at: 2, delivery: { state: 'arrived' } },
    },
  }
  const after = refusedUnread(withAnswer, ['d1'], LEFT_REASON)
  expect(after.lastActions.q1?.delivery).toEqual({ state: 'arrived' })
  expect(after.held).toEqual([])
})

test('a message whose press settled as unconfirmed is not counted as unread when the session ends', () => {
  const sent = { text: 'vitest', press: null, at: 1, row: 'i1', queuedId: null, pressedAt: 1 }
  const s: AgyState = {
    ...emptyAgyState('root'),
    sent: [
      { ...sent, deliveryId: 'd1', phase: 'uncertain' },
      { ...sent, deliveryId: 'd2', phase: 'attempting' },
    ],
    held: [{ text: 'later', deliveryId: 'd3', waitsFor: 'turn' }],
  }
  expect(unreadIds(s)).toEqual(['d3', 'd2'])
})
