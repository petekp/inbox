import { expect } from 'claude-code/testing'
import { releaseRows } from '../core/runtime/held-sends'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { withMessageArrived } from '../core/runtime/message-moves'
import { FOLD_QUIET_MS, NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { readWakeAt } from '../core/view/ui-controller-clock'
import { away, NOW } from './choice-reply-helpers'
import { test } from './test-with-timeout'
import { openOn } from './ui-controller-helpers'

test('the space of Cancel on a reply to a choice stays while the person uses the page, and goes once they stop', async () => {
  const { host, clock, id, view, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  const keepsSpaceAt = async (now: number, last: number) => {
    clock.now = now
    const { steps } = await view({ ...NO_HOLDS, shownSince: NOW - 1, listInput: { since: NOW, last } })
    return steps.decided?.choices.find(c => c.id === id)?.reply.keepsKeySpace === true
  }
  const last = NOW + SETTLED_MS + 200

  expect(await keepsSpaceAt(last + FOLD_QUIET_MS - 1, last)).toBe(true)
  expect(await keepsSpaceAt(last + FOLD_QUIET_MS, last)).toBe(false)
})

test('the space of Cancel stays from the press until a reply its host holds for longer has left, and opens no second time', async () => {
  const LONGER_MS = SETTLED_MS + 3_000
  const { host, clock, id, view } = await away()
  const slower = { ...host, settleWindowMs: LONGER_MS }
  await press(slower, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  const replyAt = async (now: number) => {
    clock.now = now
    return (await view()).steps.decided?.choices.find(c => c.id === id)?.reply
  }
  const hasSpace = async (now: number) => {
    const reply = await replyAt(now)
    return reply?.key?.label === 'Cancel' || reply?.keepsKeySpace === true
  }
  const late = NOW + LONGER_MS + 2_000
  expect((await replyAt(NOW + LONGER_MS - 1))?.key?.label).toBe('Cancel')
  for (const now of [NOW + LONGER_MS, late]) expect(await hasSpace(now)).toBe(true)

  await wakeAfterSettle(slower)
  expect((await replyAt(late))?.result?.text).toBe('✓ Sent: Keep the photos')
  expect(await hasSpace(late + 1)).toBe(false)
})

test('a look wakes to close the space of Cancel under a choice whose reply left early', async () => {
  const { host, clock, id, view } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  clock.now += SETTLED_MS / 2
  await releaseRows(host, [id], true, 0).done
  const { ui } = openOn(await host.read(), clock.now, 'overview')
  const quiet = { ...ui, listInput: null }

  expect(readWakeAt(quiet, await view(), clock.now)).toBe(NOW + SETTLED_MS)
})

test('the space of Cancel stays under a hand when a reply that waited for the next message leaves, also once it arrived', async () => {
  const { host, clock, id, view } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await host.update(async s => {
    const last = s.lastActions[id]
    if (last?.delivery?.state !== 'held') throw new Error('the reply is not held')
    const waiting = { ...last, delivery: { ...last.delivery, waitsForMessage: true as const } }
    return { ...s, lastActions: { ...s.lastActions, [id]: waiting } }
  })
  clock.now += 10 * SETTLED_MS
  const leftAt = clock.now
  await releaseRows(host, [id], true, 0).done
  const message = (await host.read()).sent.at(-1)?.deliveryId
  if (!message) throw new Error('the reply did not leave')
  const keepsSpace = async () => {
    const listInput = { since: leftAt - 1, last: clock.now }
    const { steps } = await view({ ...NO_HOLDS, shownSince: NOW - 1, listInput })
    return steps.decided?.choices.find(c => c.id === id)?.reply.keepsKeySpace === true
  }
  clock.now += 200
  expect(await keepsSpace()).toBe(true)

  await host.update(async s => withMessageArrived(s, message))
  expect((await host.read()).lastActions[id]?.delivery?.state).toBe('arrived')
  expect(await keepsSpace()).toBe(true)
})
