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

test('desktopDelivery dispatches mid-turn presses immediately without blocking the next send, and holds idle accepts for PreInvocation', async () => {
  let now = NOW
  const d = desktopDelivery<AgyState>({ now: () => now })
  const running = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: true },
    sent: [sentEntry('d1', 'first message'), sentEntry('d2', 'second message')],
  })
  const p1 = d.deliver(running, 'first message', 'd1')
  const p2 = d.deliver(running, 'second message', 'd2')

  // Mid-turn user presses dispatch immediately (Antigravity steers ui/message into the active turn).
  expect(d.pendingFor(running, now)).toEqual([{ deliveryId: 'd1', text: 'first message' }])
  expect(d.pendingFor(running, now + 1_000)).toEqual([])
  expect(d.pendingFor(running, now + 16_000)).toEqual([])
  expect(d.report('d2', { state: 'accepted', queuedId: null })).toBe(false)

  expect(d.report('d1', { state: 'accepted', queuedId: null })).toBe(true)
  expect(await p1).toEqual({ state: 'accepted', queuedId: null })

  // Accepted mid-turn send does not wait for PreInvocation before releasing the next press.
  expect(d.pendingFor(running, now + 1)).toEqual([{ deliveryId: 'd2', text: 'second message' }])
  expect(d.report('d2', { state: 'rejected', reason: 'host rejected' })).toBe(true)
  expect(await p2).toEqual({ state: 'rejected', reason: 'host rejected' })

  // Idle sends still hold the next send briefly until PreInvocation clears the accepted head from s.sent.
  const idleBoth = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: false },
    sent: [sentEntry('d3', 'third'), sentEntry('d4', 'fourth')],
  })
  const p3 = d.deliver(idleBoth, 'third', 'd3')
  const p4 = d.deliver(idleBoth, 'fourth', 'd4')
  expect(d.pendingFor(idleBoth, now + 2)).toEqual([{ deliveryId: 'd3', text: 'third' }])
  expect(d.report('d3', { state: 'accepted', queuedId: null })).toBe(true)
  expect(await p3).toEqual({ state: 'accepted', queuedId: null })
  expect(d.pendingFor(idleBoth, now + 3)).toEqual([])
  const idleAfterD3 = state({
    presence: { ...emptyAgyState('conv-1').presence, isTurnRunning: false },
    sent: [sentEntry('d4', 'fourth')],
  })
  expect(d.pendingFor(idleAfterD3, now + 4)).toEqual([{ deliveryId: 'd4', text: 'fourth' }])
  expect(d.report('d4', { state: 'accepted', queuedId: null })).toBe(true)
  expect(await p4).toEqual({ state: 'accepted', queuedId: null })
})

test('desktopDelivery ignores stale snapshots and settles unreported dispatched messages as unconfirmed', async () => {
  let now = NOW
  const d = desktopDelivery<AgyState>({ now: () => now })
  const sRecorded = state({ writtenAt: 100, sent: [sentEntry('d1', 'first')] })
  const p1 = d.deliver(sRecorded, 'first', 'd1')
  let p1Settled = false
  void p1.then(() => {
    p1Settled = true
  })

  expect(d.pendingFor(state({ writtenAt: 90, sent: [] }), now)).toEqual([{ deliveryId: 'd1', text: 'first' }])
  await Promise.resolve()
  expect(p1Settled).toBe(false)

  d.onSaved(state({ writtenAt: 95, sent: [] }))
  await Promise.resolve()
  expect(p1Settled).toBe(false)

  now += 20_000
  expect(d.pendingFor(sRecorded, now)).toEqual([])
  expect(await p1).toEqual({ state: 'unconfirmed', reason: 'The Inbox pane did not confirm delivery.' })
})

test('desktopDelivery rejects closed pane and settles stop() accurately', async () => {
  const now = NOW
  const closed = desktopDelivery<AgyState>({ now: () => now, isTabOpen: () => false })
  expect(await closed.deliver(state(), 'hello', 'd1')).toEqual({
    state: 'rejected',
    reason: 'The Inbox pane is closed.',
  })

  const d = desktopDelivery<AgyState>({ now: () => now })
  const pDispatched = d.deliver(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), 'second', 'd2')
  const pQueued = d.deliver(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), 'third', 'd3')
  expect(d.pendingFor(state({ sent: [sentEntry('d2', 'second'), sentEntry('d3', 'third')] }), now)).toEqual([
    { deliveryId: 'd2', text: 'second' },
  ])
  d.stop()
  expect(await pDispatched).toEqual({ state: 'unconfirmed', reason: LEFT_REASON })
  expect(await pQueued).toEqual({ state: 'rejected', reason: LEFT_REASON })
})

test('desktopDelivery auto-settles a dispatched message on PreInvocation arrival and rejects all on session end', async () => {
  const d = desktopDelivery<AgyState>({ now: () => NOW })
  const s = state({ sent: [sentEntry('d1', 'arrived text'), sentEntry('d2', 'still waiting')] })
  const p1 = d.deliver(s, 'arrived text', 'd1')
  const p2 = d.deliver(s, 'still waiting', 'd2')
  expect(d.pendingFor(s, NOW)).toEqual([{ deliveryId: 'd1', text: 'arrived text' }])

  d.onSaved(state({ sent: [sentEntry('d2', 'still waiting')] }))
  expect(await p1).toEqual({ state: 'accepted', queuedId: null })

  d.onSaved(state({ endedAt: NOW + 100 }))
  expect(await p2).toEqual({ state: 'rejected', reason: LEFT_REASON })
})

test('desktopDelivery rejects immediately when session already ended', async () => {
  const d = desktopDelivery<AgyState>()
  expect(await d.deliver(state({ endedAt: NOW }), 'late', 'd1')).toEqual({ state: 'rejected', reason: LEFT_REASON })
})
