import { expect, test } from 'bun:test'

import { agyDelivery, HC_BLOCKED_EXIT } from '../src/deliver'
import { emptyAgyState } from '../src/session'
import type { AgyState } from '../src/session'

type Exit = { code: number; stdout: string; stderr: string }

const PRESSED_AT = 900

function harness(exits: (number | Promise<Exit>)[]) {
  let state: AgyState = emptyAgyState('root')
  const calls: string[][] = []
  const exec = async (args: string[]) => {
    calls.push(args)
    const next = exits.shift() ?? 0
    if (typeof next !== 'number') return next
    return { code: next, stdout: '', stderr: next === 0 || next === HC_BLOCKED_EXIT ? '' : 'no terminal t31' }
  }
  const delivery = agyDelivery<AgyState>({
    exec,
    hc: 'hc',
    terminal: 't31',
    read: async () => state,
    update: async change => (state = change(state)),
    waitMs: 20,
  })
  const setRunning = (isTurnRunning: boolean) => {
    state = { ...state, presence: { ...state.presence, isTurnRunning } }
  }
  const pressed = (deliveryId: string, row: string, message: string) => {
    state = {
      ...state,
      sent: [
        ...state.sent,
        { text: message, press: null, at: PRESSED_AT, row, queuedId: null, pressedAt: PRESSED_AT, deliveryId },
      ],
      lastActions: {
        ...state.lastActions,
        [row]: {
          kind: 'talk',
          action: 'answer',
          text: 'Answer',
          at: PRESSED_AT,
          delivery: { state: 'queued', message, id: deliveryId },
        },
      },
    }
  }

  return { delivery, calls, setRunning, pressed, state: () => state }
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

test('a failed send says why, and a held message that fails leaves the queue and fails its row', async () => {
  const h = harness([2, 2])
  expect(await h.delivery.deliver(h.state(), 'answer', 'd1')).toEqual({
    state: 'rejected',
    reason: 'hc send exited 2: no terminal t31',
  })
  h.setRunning(true)
  h.pressed('d2', 'q1', 'later')
  await h.delivery.deliver(h.state(), 'later', 'd2')
  h.setRunning(false)
  expect(await h.delivery.releaseHeld()).toEqual({ state: 'rejected', reason: 'hc send exited 2: no terminal t31' })
  expect(h.state().held).toEqual([])
  expect(h.state().sent).toEqual([])
  expect(h.state().lastActions.q1?.delivery).toEqual({
    state: 'failed',
    reason: 'hc send exited 2: no terminal t31',
    id: 'd2',
  })
})

test("a send hc holds for the person's unfinished draft reads queued, and its later exit settles the row", async () => {
  let finish: (exit: Exit) => void = () => {}
  const waiting = new Promise<Exit>(resolve => {
    finish = resolve
  })
  const h = harness([waiting])
  h.pressed('d1', 'q1', 'answer')
  expect(await h.delivery.deliver(h.state(), 'answer', 'd1')).toEqual({ state: 'accepted', queuedId: 'd1' })
  expect(h.state().lastActions.q1?.delivery?.state).toBe('queued')
  finish({ code: 3, stdout: '', stderr: 'the terminal closed' })
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(h.state().lastActions.q1?.delivery).toEqual({
    state: 'failed',
    reason: 'hc send exited 3: the terminal closed',
    id: 'd1',
  })
  expect(h.state().sent).toEqual([])
})
