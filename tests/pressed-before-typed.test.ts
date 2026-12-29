import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { typedAt, typedSinceTurn } from '../core/domain/presence'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import {
  givePressedBefore,
  pressedBeforeRead,
  pressedBeforeRefused,
  queuedBefore,
} from '../core/runtime/pressed-before-typed'
import { recorded } from '../core/runtime/session-presses'
import { withTypedTime } from '../core/runtime/session-turns'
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
  const type = async (text: string, since = 0) => {
    world.clock += 100
    const typed = typedAt(text, world.clock, since)
    await host.update(s => withTypedTime(s, typed))

    return typed
  }
  const give = async (text: string, room?: number) =>
    givePressedBefore(CLAUDE_CODE, host, text, typedAt(text, world.clock + 1), { roomBytes: room })
  const settle = async () => {
    world.clock += host.settleWindowMs
    await wakeAfterSettle(host)
  }

  return { world, host, answer, type, give, settle }
}

const DEPLOY = { kind: 'question', ask: 'Deploy to production?', options: ['Yes', 'No'] }
const TESTS = { kind: 'question', ask: 'Run the tests first?', options: ['Yes', 'No'] }

const DEPLOYED = 'Re "Deploy to production?": Yes'
const NEWER =
  'The user pressed this before the last message they typed. If that message is above, follow it where the two differ. If you see none, go by this answer.'

test('answers waiting for Cancel go beside the message typed after them, in the order pressed, and are never sent again', async () => {
  const { world, host, answer, give, type, settle } = await askedSession([DEPLOY, TESTS])
  const second = await answer(1, 'No')
  const first = await answer(0, 'Yes')
  await type('stop, do not deploy')

  const given = await give('stop, do not deploy')
  if (!given) throw new Error('nothing given')
  await pressedBeforeRead(host, given.deliveryId)
  await settle()

  expect(given.note.split('\n').slice(1)).toEqual([
    'Re "Run the tests first?": No',
    DEPLOYED,
    'The prompt is newer. Where the two differ, follow the prompt.',
  ])
  const s = await host.read()
  expect(world.sent).toEqual([])
  expect(s.sent).toEqual([])
  expect([first, second].map(id => s.lastActions[id]?.delivery?.state)).toEqual(['arrived', 'arrived'])
})

test('an answer pressed after the typed message, or beside a message another agent typed, waits for Cancel and says nothing about order', async () => {
  const { world, host, answer, give, type, settle } = await askedSession([DEPLOY])
  const typed = await type('look at the logs')
  await answer(0, 'Yes')

  expect(await givePressedBefore(CLAUDE_CODE, host, 'look at the logs', typed)).toBeNull()
  expect(await give('<hc from="t9 other">done</hc>')).toBeNull()
  await settle()

  expect(world.sent).toEqual([DEPLOYED])
})

test('answers sent after a message typed while they waited say under the ones pressed before it that a newer message may exist', async () => {
  const { world, answer, type, settle } = await askedSession([DEPLOY, TESTS])
  await answer(0, 'Yes')
  await type('stop')
  await answer(1, 'No')

  await settle()

  expect(world.sent).toEqual([[DEPLOYED, NEWER, 'Re "Run the tests first?": No'].join('\n')])
})

test('a typed message names the answers sent before it that the agent has not read, and none sent after it', async () => {
  const { world, host, answer, settle } = await askedSession([DEPLOY, TESTS])
  await answer(0, 'Yes')
  await settle()
  const typed = typedAt('stop', world.clock + 1)
  world.clock += 100
  await answer(1, 'No')
  await settle()
  const s = await host.read()
  const deploySend = s.sent[0]?.deliveryId
  if (!deploySend) throw new Error('nothing sent')

  expect(queuedBefore(s, 'stop', typed)).toBe(
    'inbox: you may still get the user\'s earlier answer to "Deploy to production?": Yes. They typed this prompt after it. Where the two differ, follow the prompt.',
  )
  expect(queuedBefore(s, 'stop', typedAt('stop', world.clock + 1))).toBe(
    'inbox: you may still get the user\'s earlier answer to "Deploy to production?": Yes, and their earlier answer to "Run the tests first?": No. They typed this prompt after them. Where they differ, follow the prompt.',
  )
  expect(queuedBefore(s, DEPLOYED, typed)).toBeNull()
  expect(queuedBefore(s, 'stop', null)).toBeNull()
  await pressedBeforeRead(host, deploySend)
  expect(queuedBefore(await host.read(), 'stop', typed)).toBeNull()
})

test('a typed message names an unread press that answers no question by how its message starts', async () => {
  const { host } = await askedSession([DEPLOY])
  const s = await host.read()
  const fix = { text: 'Fix the failing check.\nIts log is below.', press: null, at: 10, row: 'r1', queuedId: null }

  expect(queuedBefore({ ...s, sent: [{ ...fix, pressedAt: 10, deliveryId: 'd1' }] }, 'stop', typedAt('stop', 20))).toBe(
    'inbox: you may still get the user\'s earlier message, which starts "Fix the failing check". They typed this prompt after it. Where the two differ, follow the prompt.',
  )
})

test('an answer too long to go beside the typed message goes as its own message and says that a newer one may exist', async () => {
  const { world, answer, give, type, settle } = await askedSession([DEPLOY])
  await answer(0, 'Yes')
  await type('stop')

  expect(await give('stop', 100)).toBeNull()
  await settle()

  expect(world.sent).toEqual([`${DEPLOYED}\n${NEWER}`])
})

test('an answer pressed before the time the host can order presses from goes as its own message and says nothing about order', async () => {
  const { world, host, answer, type, settle } = await askedSession([DEPLOY])
  await answer(0, 'Yes')
  const typed = await type('stop', world.clock + 1)

  expect(await givePressedBefore(CLAUDE_CODE, host, 'stop', typed)).toBeNull()
  await settle()

  expect(world.sent).toEqual([DEPLOYED])
})

test('an answer that waits for a typed message came before the one that carries it, also when the host cannot order the two', async () => {
  const { world, host, answer, type, settle } = await askedSession([DEPLOY, TESTS])
  await host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
  await answer(0, 'Yes')
  const stop = await type('stop')
  await answer(1, 'No')
  const waits = { ...host, waitsFor: () => 'message' as const }
  world.clock += host.settleWindowMs
  await wakeAfterSettle(waits)

  const typed = await type('go on', world.clock + 1)
  const given = await givePressedBefore(CLAUDE_CODE, host, 'go on', typed, { typedBefore: stop?.at })
  await settle()

  expect(given?.note.split('\n').slice(1)).toEqual([
    DEPLOYED,
    NEWER,
    'Re "Run the tests first?": No',
    'The prompt is newer. Where the two differ, follow the prompt.',
  ])
  expect(world.sent).toEqual([])
})

test('a host that hears a message only as the agent reads it orders it after the presses made since the last turn ended', async () => {
  const { host } = await askedSession([DEPLOY])
  const s = await host.read()
  const withPresence = (more: Partial<typeof s.presence>) => ({ ...s, presence: { ...s.presence, ...more } })

  expect(typedSinceTurn(withPresence({ isTurnRunning: true }), 'stop', 500)).toBeNull()
  expect(typedSinceTurn(withPresence({ isTurnRunning: false, lastReplyAt: 400 }), 'stop', 500)).toEqual({
    at: 500,
    since: 400,
  })
})

test('an answer beside a typed message the host refused opens its question again as not sent', async () => {
  const { host, answer, give } = await askedSession([DEPLOY])
  const id = await answer(0, 'Yes')
  const given = await give('stop')
  if (!given) throw new Error('nothing given')
  expect((await host.read()).lastActions[id]?.delivery?.state).toBe('queued')

  await pressedBeforeRefused(host, given.deliveryId, 'blocked by a hook')

  const s = await host.read()
  expect(s.ledger.items.map(item => item.id)).toEqual([id])
  expect(s.lastActions[id]?.delivery).toMatchObject({ state: 'failed', reason: 'blocked by a hook' })
  expect(s.sent).toEqual([])
})
