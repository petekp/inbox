import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { givePressedBefore, pressedBeforeRead, pressedBeforeRefused } from '../core/runtime/pressed-before-typed'
import { recorded } from '../core/runtime/session-presses'
import { messageTyped } from '../core/runtime/session-turns'
import { NO_HOLDS } from '../core/view/timing'
import { memoryCommandStore } from './memory-command-store'
import { fakeHost } from './session-fake-host'

async function askedSession(records: Record<string, unknown>[]) {
  const world = { clock: 1_000_000, sent: [] as string[] }
  const { host: scripted } = fakeHost(async () => null)
  const host = {
    ...scripted,
    now: () => world.clock,
    commands: memoryCommandStore(),
    deliver: async (_s: unknown, text: string) => {
      world.sent.push(text)
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const args of records)
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', args, world.clock, TOOL_FIELDS, null).state)
  const ids = (await host.read()).ledger.items.map(item => item.id)
  const answer = async (at: number, option: string, commandId?: string) => {
    const id = ids[at]
    if (id === undefined) throw new Error('no such question')
    world.clock += 100
    await press(host, { action: 'answer', id, option }, false, NO_HOLDS, commandId)

    return id
  }
  const settle = async () => {
    world.clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }

  return { world, host, answer, settle }
}

const DEPLOY = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
const TESTS = { kind: 'question', ask: 'Run the tests first?', options: ['Yes', 'No'] }

test('answers waiting for Cancel go beside the message typed after them, in the order pressed, and are never sent again', async () => {
  const { world, host, answer, settle } = await askedSession([DEPLOY, TESTS])
  const second = await answer(1, 'No')
  const first = await answer(0, 'Yes')

  const given = await givePressedBefore(CLAUDE_CODE, host, 'stop, do not deploy', { isRead: true })
  await settle()

  expect(given?.note).toContain('Re "Run the tests first?": No\nRe "Deploy to production?": Yes')
  expect(given?.note).toContain('The typed message is newer.')
  const s = await host.read()
  expect(world.sent).toEqual([])
  expect(s.sent).toEqual([])
  expect([first, second].map(id => s.lastActions[id]?.delivery?.state)).toEqual(['arrived', 'arrived'])
})

test('an answer pressed after the typed message, or beside a message another agent typed, waits for Cancel as before', async () => {
  const { world, host, answer, settle } = await askedSession([DEPLOY])
  expect(await givePressedBefore(CLAUDE_CODE, host, 'look at the logs', { isRead: true })).toBeNull()
  await answer(0, 'Yes')
  const fromAgent = '<hc from="t9 other">done</hc>'

  expect(await givePressedBefore(CLAUDE_CODE, host, fromAgent, { isRead: true })).toBeNull()
  await settle()

  expect(world.sent).toEqual(['Re "Deploy to production?": Yes'])
})

test('an answer whose typed message the host heard before the agent read it waits for that message, or for the turn to end', async () => {
  const { world, host, answer, settle } = await askedSession([DEPLOY])
  await host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  await answer(0, 'Yes')
  await host.update(s => messageTyped(s, world.clock + 50, 'stop'))

  await settle()
  expect(world.sent).toEqual([])

  await host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: false } }))
  await settle()
  expect(world.sent).toEqual(['Re "Deploy to production?": Yes'])
})

test('an answer beside a queued typed message reads queued until the agent has that message', async () => {
  const { host, answer } = await askedSession([DEPLOY])
  const id = await answer(0, 'Yes')
  const given = await givePressedBefore(CLAUDE_CODE, host, 'stop', { isRead: false })
  if (!given) throw new Error('nothing given')
  expect((await host.read()).lastActions[id]?.delivery?.state).toBe('queued')

  await pressedBeforeRead(host, given.deliveryId)

  expect((await host.read()).lastActions[id]?.delivery?.state).toBe('arrived')
})

test('an answer beside a typed message the host refused opens its question again as not sent', async () => {
  const { host, answer } = await askedSession([DEPLOY])
  const id = await answer(0, 'Yes')
  const given = await givePressedBefore(CLAUDE_CODE, host, 'stop', { isRead: false })
  if (!given) throw new Error('nothing given')

  await pressedBeforeRefused(host, given.deliveryId, 'blocked by a hook')

  const s = await host.read()
  expect(s.ledger.items.map(item => item.id)).toEqual([id])
  expect(s.lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: 'blocked by a hook' })
  expect(s.sent).toEqual([])
})
