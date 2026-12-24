import { expect, test } from 'bun:test'

import { LEFT_REASON } from '../src/deliver'
import { desktopDelivery } from '../src/desktop-delivery'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'

const NOW = 1_800_000_000_000

const state = (over: Partial<AgyState> = {}): AgyState => ({ ...emptyAgyState('conv-1'), ...over })

const sentEntry = (deliveryId: string, text: string) => ({
  text,
  press: null,
  at: NOW,
  row: 'r1',
  queuedId: null,
  pressedAt: NOW,
  deliveryId,
  phase: 'attempting' as const,
})

test('desktopDelivery holds during running turn, waits for PreInvocation arrival after accept, and dispatches FIFO', async () => {
  let now = NOW
  const d = desktopDelivery<AgyState>({ now: () => now })
  const running = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: true },
    sent: [sentEntry('d1', 'first message'), sentEntry('d2', 'second message')],
  })
  const p1 = d.deliver(running, 'first message', 'd1')
  const p2 = d.deliver(running, 'second message', 'd2')

  expect(d.pendingFor(running, now)).toEqual([])

  const idleBoth = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: false },
    sent: [sentEntry('d1', 'first message'), sentEntry('d2', 'second message')],
  })
  expect(d.pendingFor(idleBoth, now)).toEqual([{ deliveryId: 'd1', text: 'first message' }])
  // Not re-dispatched before timeout.
  expect(d.pendingFor(idleBoth, now + 1_000)).toEqual([])
  // Undispatched non-head report is ignored.
  expect(d.report('d2', { state: 'accepted', queuedId: null })).toBe(false)
  // Re-dispatched after timeout if unanswered (e.g. iframe reloaded before send).
  now += 16_000
  expect(d.pendingFor(idleBoth, now)).toEqual([{ deliveryId: 'd1', text: 'first message' }])

  expect(d.report('d1', { state: 'accepted', queuedId: null })).toBe(true)
  expect(await p1).toEqual({ state: 'accepted', queuedId: null })

  // Accepted head holds back d2 until PreInvocation clears d1 from s.sent (or arrival timeout).
  expect(d.pendingFor(idleBoth, now + 1)).toEqual([])

  const idleAfterD1 = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: false },
    sent: [sentEntry('d2', 'second message')],
  })
  expect(d.pendingFor(idleAfterD1, now + 2)).toEqual([{ deliveryId: 'd2', text: 'second message' }])
  expect(d.report('d2', { state: 'rejected', reason: 'host rejected' })).toBe(true)
  expect(await p2).toEqual({ state: 'rejected', reason: 'host rejected' })
})

test('desktopDelivery reconciles arrivals in pendingFor, rejects closed pane, and settles stop() accurately', async () => {
  const now = NOW
  const closed = desktopDelivery<AgyState>({ now: () => now, isTabOpen: () => false })
  expect(await closed.deliver(state(), 'hello', 'd1')).toEqual({
    state: 'rejected',
    reason: 'The Inbox pane is closed.',
  })

  const d = desktopDelivery<AgyState>({ now: () => now })
  const p1 = d.deliver(state({ sent: [sentEntry('d1', 'first')] }), 'first', 'd1')
  // Arrived before next poll (removed from s.sent): pendingFor reconciles and never re-dispatches.
  expect(d.pendingFor(state({ sent: [] }), now)).toEqual([])
  expect(await p1).toEqual({ state: 'accepted', queuedId: null })

  const pDispatched = d.deliver(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), 'second', 'd2')
  const pQueued = d.deliver(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), 'third', 'd3')
  expect(d.pendingFor(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), now)).toEqual([
    { deliveryId: 'd2', text: 'second' },
  ])
  d.stop()
  expect(await pDispatched).toEqual({ state: 'unconfirmed', reason: LEFT_REASON })
  expect(await pQueued).toEqual({ state: 'rejected', reason: LEFT_REASON })
})

test('desktopDelivery auto-settles on PreInvocation arrival and rejects all on session end', async () => {
  const d = desktopDelivery<AgyState>()
  const s = state()
  const p1 = d.deliver(s, 'arrived text', 'd1')
  const p2 = d.deliver(s, 'still waiting', 'd2')
  d.onSaved(state({ sent: [sentEntry('d2', 'still waiting')] }))
  expect(await p1).toEqual({ state: 'accepted', queuedId: null })

  d.onSaved(state({ endedAt: NOW + 100 }))
  expect(await p2).toEqual({ state: 'rejected', reason: LEFT_REASON })
})

test('desktopDelivery rejects immediately when session already ended', async () => {
  const d = desktopDelivery<AgyState>()
  expect(await d.deliver(state({ endedAt: NOW }), 'late', 'd1')).toEqual({ state: 'rejected', reason: LEFT_REASON })
})
