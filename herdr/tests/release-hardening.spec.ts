import { expect, test } from 'bun:test'

import { NO_HOLDS } from '../../core/view/timing'
import type { PressKind } from '../../types'
import { tabOf } from '../src/follow'
import { GIVE_UP_MS } from '../src/out'
import { placesOn } from '../src/place'
import { PressQueue } from '../src/press-queue'
import type { PressTarget, QueueIo } from '../src/press-queue'
import { AGENT, NOW, demoScreen } from './fixtures'

const { view } = demoScreen()
const rowId = view.needsYou.questions[0]!.id
const target: PressTarget = {
  appHome: '/app',
  sessionId: 's1',
  terminal: 't9',
  view,
  holds: NO_HOLDS,
  projectFolder: '/w',
  machine: null,
  when: [],
}
const opts = (label: string, kind: PressKind | null, uiPressId: number) => ({ effects: [], label, kind, uiPressId })

test('PressQueue keeps unshown and shown presses in outs/shown during async claim and preserves order if claim fails', async () => {
  const clock = { now: NOW }
  const files = new Map<string, string>()
  let resolveClaim!: (claimed: boolean) => void
  const io: QueueIo = {
    now: () => clock.now,
    random: () => 0.5,
    write: async (path, text) => (files.set(path, text), null),
    isGone: async () => false,
    claim: async () => new Promise<boolean>(resolve => (resolveClaim = resolve)),
    wake: async () => undefined,
  }

  // Unshown press (Discuss) stays in outs (buttons remain out) while claim() is in flight
  const unshownQueue = new PressQueue(io)
  const discuss = unshownQueue.send(target, { action: 'discuss', id: rowId }, opts('Discuss', 'talk', 1))
  if (discuss.is !== 'sent') throw new Error('refused')
  await discuss.finish(
    async (_e, p) => p,
    () => undefined,
  )
  clock.now = NOW + GIVE_UP_MS
  const settlingUnshown = unshownQueue.settle(view, null, AGENT)
  await Promise.resolve()
  await Promise.resolve()
  expect(unshownQueue.outs).toHaveLength(1)
  expect(unshownQueue.isAwaiting()).toBe(true)
  resolveClaim(true)
  await settlingUnshown
  expect(unshownQueue.outs).toHaveLength(0)

  // Shown press (Done) keeps shown populated during claim, preserves ordering with a newer press, and clears behind on claim=true
  let claim2!: (claimed: boolean) => void
  const shownQueue = new PressQueue({ ...io, claim: async () => new Promise<boolean>(resolve => (claim2 = resolve)) })
  const first = shownQueue.send(target, { action: 'done', id: rowId }, opts('Done', 'mark', 2))
  if (first.is !== 'sent') throw new Error('refused')
  await first.finish(
    async (_e, p) => p,
    () => undefined,
  )
  clock.now = NOW + GIVE_UP_MS * 2
  const settlingShown = shownQueue.settle(view, null, AGENT)
  await Promise.resolve()
  await Promise.resolve()
  expect(shownQueue.shown).toHaveLength(1)
  expect(shownQueue.outs).toHaveLength(1)

  // Queue a second shown press while claim() is awaiting
  const second = shownQueue.send(target, { action: 'dismiss', id: rowId }, opts('Dismiss', 'mark', 3))
  if (second.is !== 'sent') throw new Error('refused')
  expect(shownQueue.outs.map(o => o.uiPressId)).toEqual([2, 3])
  expect(shownQueue.outs[1]?.behind).toBe(shownQueue.outs[0]?.pressId)

  // If host actually took the first press (claim returns false), order remains [2, 3]
  claim2(false)
  await settlingShown
  expect(shownQueue.outs.map(o => [o.uiPressId, o.isTaken])).toEqual([
    [2, true],
    [3, false],
  ])
})

test('layout-block tabOf does not pin when visiting a tab that happens to have an inbox split pane', () => {
  const panes = [
    { pane: 'p1', tab: 'tab1', mod: null },
    { pane: 'p2', tab: 'tab2', mod: 'inbox' },
    { pane: 'p3', tab: 'tab3', mod: null },
  ]
  expect(tabOf(undefined, panes, 'tab2', 'tab1', true)).toBe('tab2')
  expect(tabOf(undefined, panes, 'tab3', 'tab2', true)).toBe('tab3')
  // Split pane (isLayoutBlock=false) stays pinned to tab2 even when tab3 has focus
  expect(tabOf(undefined, panes, 'tab3', 'tab2', false)).toBe('tab2')
})

test('remote place.read does not cache lastSum when readSessionFile returns torn', async () => {
  const place = placesOn(
    {
      home: () => '/home/me',
      appHome: () => '/app',
      readTextFile: async () => '{"format":1, broken',
      writeTextFile: async () => null,
      exec: async () => ({ code: 0, stdout: '123 42 /remote/s1.json\n', stderr: '' }),
      hc: async () => ({ code: 0, stdout: '', stderr: '' }),
    },
    {
      now: () => NOW,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    () => ({
      now: () => NOW,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    }),
  )('box-2', '/remote')

  const sleep = async () => undefined
  const first = await place.read('s1', sleep, false)
  expect(first).toEqual({ is: 'torn' })
  // Second check with same cksum must NOT return 'unchanged' because first read was torn
  const second = await place.read('s1', sleep, true)
  expect(second).toEqual({ is: 'torn' })
})

test('remote place.read skips caching lastSum on missing when cksum succeeded, but caches empty sum when cksum failed', async () => {
  const sleep = async () => undefined
  const noopIo = {
    now: () => NOW,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }

  let readsWithSum = 0
  const missingAfterSum = placesOn(
    {
      home: () => '/home/me',
      appHome: () => '/app',
      readTextFile: async () => {
        readsWithSum++
        return null
      },
      writeTextFile: async () => null,
      exec: async () => ({ code: 0, stdout: '1 10 /p\n', stderr: '' }),
      hc: async () => ({ code: 0, stdout: '', stderr: '' }),
    },
    noopIo,
    () => noopIo,
  )('box-3', '/remote')

  expect(await missingAfterSum.read('s4', sleep, true)).toEqual({ is: 'missing' })
  expect(await missingAfterSum.read('s4', sleep, true)).toEqual({ is: 'missing' })
  expect(readsWithSum).toBe(2)

  let readsWithoutSum = 0
  const missingWithoutSum = placesOn(
    {
      home: () => '/home/me',
      appHome: () => '/app',
      readTextFile: async () => {
        readsWithoutSum++
        return null
      },
      writeTextFile: async () => null,
      exec: async () => ({ code: 1, stdout: '', stderr: 'No such file' }),
      hc: async () => ({ code: 0, stdout: '', stderr: '' }),
    },
    noopIo,
    () => noopIo,
  )('box-4', '/remote')

  expect(await missingWithoutSum.read('s4', sleep, true)).toEqual({ is: 'missing' })
  expect(await missingWithoutSum.read('s4', sleep, true)).toEqual({ is: 'unchanged' })
  expect(readsWithoutSum).toBe(1)
})
