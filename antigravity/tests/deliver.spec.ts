import { expect, test } from 'bun:test'

import { agyDelivery, HC_BLOCKED_EXIT, prepareDelivery, refusedHeld } from '../src/deliver'
import { emptyAgyState } from '../src/state'
import type { AgyState } from '../src/state'

type Exit = { code: number; stdout: string; stderr: string }

const PRESSED_AT = 900

function harness(exits: (number | Promise<Exit>)[], arrivalWaitMs = 1000) {
  let state: AgyState = emptyAgyState('root')
  const calls: string[][] = []
  const refused: string[][] = []
  let clock = 1000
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
    now: () => clock,
    read: async () => state,
    update: async change => (state = change(state)),
    refuse: async (ids, reason) => {
      refused.push(ids)
      state = refusedHeld(state, ids, reason)
    },
    arrivalWaitMs,
  })
  const save = (change: (s: AgyState) => AgyState) => delivery.onSaved((state = change(state)))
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
  const press = (deliveryId: string, message: string) => {
    pressed(deliveryId, `row-${deliveryId}`, message)
    return delivery.deliver(state, message, deliveryId)
  }
  const arrived = (deliveryId: string) =>
    save(s => ({
      ...s,
      sent: s.sent.filter(x => x.deliveryId !== deliveryId),
      presence: { ...s.presence, isTurnRunning: true },
    }))
  const turnEnded = () => save(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  const settled = async <T>(p: Promise<T>) => Promise.race([p, new Promise(r => setTimeout(() => r('pending'), 5))])

  const tick = (ms: number) => {
    clock += ms
  }

  return { delivery, calls, refused, tick, press, arrived, turnEnded, save, settled, state: () => state }
}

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
  expect(h.state().held).toEqual([{ text: 'answer', deliveryId: 'd1', waitsFor: 'dialog', blockedAt: 1000 }])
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

test('a message cannot be prepared outside a Herdr terminal or without hc', () => {
  expect(() => prepareDelivery(null, 'hc')).toThrow('agy runs outside a Herdr terminal')
  expect(() => prepareDelivery('t31', null)).toThrow('hc was not found')
  expect(() => prepareDelivery('t31', 'hc')).not.toThrow()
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
  await h.save(s => ({ ...refusedHeld(s, ['d1'], 'left'), endedAt: 2000 }))
  expect(await held).toEqual({ state: 'rejected', reason: 'left the conversation before the agent read it' })
  expect(h.calls).toEqual([])
  expect(await h.press('d2', 'after end')).toEqual({
    state: 'rejected',
    reason: 'left the conversation before the agent read it',
  })
})
