import { expect, test } from 'bun:test'

import type { Run } from '../../core/domain/gh'
import { agyDelivery, HC_BLOCKED_EXIT } from '../src/deliver'
import { emptyAgyState } from '../src/session'
import type { AgyState } from '../src/session'

function harness(exits: number[]) {
  let state: AgyState = emptyAgyState('root')
  const calls: string[][] = []
  const run: Run = async args => {
    calls.push(args)
    const code = exits.shift() ?? 0
    return { code, stdout: '', stderr: code === 0 || code === HC_BLOCKED_EXIT ? '' : 'no terminal t31' }
  }
  const delivery = agyDelivery<AgyState>({
    run,
    hc: 'hc',
    terminal: 't31',
    read: async () => state,
    update: async change => (state = change(state)),
    now: () => 1000,
  })
  const setRunning = (isTurnRunning: boolean) => {
    state = { ...state, presence: { ...state.presence, isTurnRunning } }
  }

  return { delivery, calls, setRunning, state: () => state }
}

test('an idle agy gets the exact text through plain hc send, with no --if and no --force', async () => {
  const h = harness([0])
  const text = 'Re "Use Node or Python?": Node\nwith a second line'
  expect(await h.delivery.deliver(h.state(), text, 'd1')).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls).toEqual([['hc', 'send', 't31', text]])
})

test('a message sent while the turn runs waits, then goes once the turn has ended, one per turn', async () => {
  const h = harness([0, 0])
  h.setRunning(true)
  expect(await h.delivery.deliver(h.state(), 'first', 'd1')).toEqual({ state: 'accepted', queuedId: 'd1' })
  expect(await h.delivery.deliver(h.state(), 'second', 'd2')).toEqual({ state: 'accepted', queuedId: 'd2' })
  expect(await h.delivery.releaseHeld()).toBeNull()
  expect(h.calls).toEqual([])
  h.setRunning(false)
  expect(await h.delivery.releaseHeld()).toEqual({ state: 'accepted', queuedId: null })
  expect(h.calls).toEqual([['hc', 'send', 't31', 'first']])
  expect(h.state().held.map(m => m.text)).toEqual(['second'])
  expect(await h.delivery.deliver(h.state(), 'third', 'd3')).toEqual({ state: 'accepted', queuedId: 'd3' })
  expect(h.state().held.map(m => m.text)).toEqual(['second', 'third'])
})

test('a terminal with a dialog open refuses the send, and the message waits for the dialog', async () => {
  const h = harness([HC_BLOCKED_EXIT, HC_BLOCKED_EXIT, 0])
  expect(await h.delivery.deliver(h.state(), 'answer', 'd1')).toEqual({ state: 'accepted', queuedId: 'd1' })
  expect(h.state().held).toEqual([{ text: 'answer', deliveryId: 'd1', waitsFor: 'dialog' }])
  expect(await h.delivery.releaseHeld()).toBeNull()
  expect(h.state().held.length).toBe(1)
  expect(await h.delivery.releaseHeld()).toEqual({ state: 'accepted', queuedId: null })
  expect(h.state().held).toEqual([])
})

test('a failed send says why, and a held message that fails leaves the queue', async () => {
  const h = harness([2, 2])
  expect(await h.delivery.deliver(h.state(), 'answer', 'd1')).toEqual({
    state: 'rejected',
    reason: 'hc send exited 2: no terminal t31',
  })
  h.setRunning(true)
  await h.delivery.deliver(h.state(), 'later', 'd2')
  h.setRunning(false)
  expect(await h.delivery.releaseHeld()).toEqual({ state: 'rejected', reason: 'hc send exited 2: no terminal t31' })
  expect(h.state().held).toEqual([])
})
