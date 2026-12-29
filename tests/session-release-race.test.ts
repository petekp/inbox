import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, startPress, wakeAfterSettle } from '../core/runtime/host-press'
import { recorded } from '../core/runtime/session-presses'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import { orderedKeys } from '../core/runtime/session-host'
import { fakeHost } from './session-fake-host'

test('a Discuss pressed while a held Fix is being sent waits, so the Fix goes with its row and a late refusal marks it Not sent', async (_, on) => {
  const tasks = mock.clock(on, { now: 1_000_000 })
  let clock = 1_000_000
  const scripted = fakeHost(async () => null).host
  let openSave = () => {}
  const saving = new Promise<void>(resolve => (openSave = resolve))
  let isSaveGated = false
  const events: string[] = []
  let failedReason: string | undefined
  let refuseFix = () => {}
  const refused = new Promise<void>(resolve => (refuseFix = resolve))
  let id = ''
  const host = {
    ...scripted,
    now: () => clock,
    update: async (change: (s: Session) => Session | Promise<Session>) => {
      const next = await scripted.update(change)
      const delivery = next.lastActions[id]?.delivery
      if (delivery?.state === 'failed') failedReason = delivery.reason
      if (isSaveGated) {
        isSaveGated = false
        await saving
      }
      return next
    },
    deliver: async (s: Session, text: string, deliveryId: string) => {
      const press = text.startsWith('Please address') ? 'Fix' : 'Discuss'
      const delivery = s.lastActions[id]?.delivery
      const isOnRow = delivery !== undefined && 'id' in delivery && delivery.id === deliveryId
      events.push(`${press} sent ${isOnRow ? 'with' : 'without'} its row`)
      if (press === 'Discuss') return { state: 'accepted' as const, queuedId: null }
      await refused
      return { state: 'rejected' as const, reason: 'the session was stopped' }
    },
  }
  const finding = {
    kind: 'finding',
    title: 'The cache test is flaky',
    detail: 'It times out under load.',
    finding_kind: 'issue',
  }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', finding, clock, TOOL_FIELDS, null).state)
  const recordedId = (await host.read()).ledger.findings[0]?.id
  if (!recordedId) throw new Error('the finding was not recorded')
  id = recordedId
  await press(host, { action: 'address', id }, false, NO_HOLDS)
  clock += host.settleWindowMs
  isSaveGated = true
  const releasing = wakeAfterSettle(host)
  await tasks.settle()
  expect(isSaveGated).toBe(false)
  const pressing = press(host, { action: 'discuss', id }, false, NO_HOLDS).then(() => {
    events.push('Discuss pressed')
  })
  await tasks.settle()
  expect(events).toEqual([])
  openSave()
  await tasks.settle()
  expect(events).toEqual(['Fix sent with its row'])
  refuseFix()
  await Promise.all([releasing, pressing])

  expect(events).toEqual(['Fix sent with its row', 'Discuss sent with its row', 'Discuss pressed'])
  expect(failedReason).toBe('the session was stopped')
})

test('two simultaneous typed replies reach the same row in order', async () => {
  const base = fakeHost(async () => null)
  const updates = orderedKeys()
  let now = 1_000_000
  const host = {
    ...base.host,
    now: () => now,
    update: (change: (s: Session) => Session | Promise<Session>) => updates.run('chat', () => base.host.update(change)),
  }
  const input = { kind: 'task', ask: 'Sign in to staging' }
  await host.update(s => recorded(CLAUDE_CODE, s, 'record', input, now, TOOL_FIELDS, null).state)
  const id = (await host.read()).ledger.items[0]?.id
  if (!id) throw new Error('Expected the task')
  const send = (text: string) => press(host, { action: 'type', id, text }, false, NO_HOLDS)
  await Promise.all([send('Which account?'), send('What about staging?')])
  now += host.settleWindowMs
  await wakeAfterSettle(host)
  expect(base.delivered.map(text => text.split('\n').at(-1))).toEqual([
    'My question about it: Which account?',
    'My question about it: What about staging?',
  ])
})

function turnRunning(on: Parameters<typeof mock.clock>[0]) {
  let clock = 1_000_000
  let startNextTurn = () => {}
  const nextTurnStarts = new Promise<void>(resolve => (startNextTurn = resolve))
  const events: string[] = []
  const base = fakeHost(async () => null).host
  let isReadHeldAfterSend = false
  let heldRead: Promise<void> | null = null
  let openRead = () => {}
  const host = {
    ...base,
    now: () => clock,
    read: async () => {
      const held = heldRead
      heldRead = null
      if (held) await held
      return base.read()
    },
    update: async (change: (s: Session) => Session | Promise<Session>) => {
      const before = (await base.read()).sent.length
      const next = await base.update(change)
      if (isReadHeldAfterSend && next.sent.length > before) {
        isReadHeldAfterSend = false
        heldRead = new Promise<void>(resolve => (openRead = resolve))
      }
      return next
    },
    isDeliveryHeldUntilRun: true,
    deliver: async (s: Session, text: string, deliveryId: string) => {
      const isOnRow = Object.values(s.lastActions).some(
        a => a.delivery && 'id' in a.delivery && a.delivery.id === deliveryId,
      )
      events.push(`${text.split('\n')[0]} sent ${isOnRow ? 'with' : 'without'} its row`)
      await nextTurnStarts
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const record = async (input: Record<string, unknown>) => {
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', input, clock, TOOL_FIELDS, null).state)
  }
  const tasks = mock.clock(on, { now: clock })
  const settled = () => tasks.settle()
  const isSettled = (pressing: Promise<unknown>) =>
    Promise.race([pressing.then(() => true), settled().then(() => false)])
  const nextTurn = async () => {
    await host.update(s => ({ ...s, presence: { ...s.presence, isTurnRunning: true } }))
    startNextTurn()
    await settled()
  }

  const holdReadAfterNextSend = () => {
    isReadHeldAfterSend = true
    return async () => {
      openRead()
      await settled()
    }
  }

  return {
    host,
    events,
    record,
    settled,
    isSettled,
    nextTurn,
    holdReadAfterNextSend,
    advance: (ms: number) => (clock += ms),
  }
}

test('a Discuss pressed while the agent works, on a finding whose Fix went after its Undo, is saved before the turn ends', async (_, on) => {
  const turn = turnRunning(on)
  await turn.record({
    kind: 'finding',
    title: 'The cache test is flaky',
    detail: 'It times out.',
    finding_kind: 'issue',
  })
  const id = (await turn.host.read()).ledger.findings[0]?.id
  if (!id) throw new Error('the finding was not recorded')
  await press(turn.host, { action: 'address', id }, false, NO_HOLDS)
  turn.advance(turn.host.settleWindowMs)
  const openRead = turn.holdReadAfterNextSend()
  const releasing = wakeAfterSettle(turn.host)
  await turn.settled()

  const starting = startPress(turn.host, { action: 'discuss', id }, false, NO_HOLDS)

  expect(await turn.isSettled(starting)).toBe(false)
  await openRead()
  expect(await turn.isSettled(starting)).toBe(true)
  const last = (await turn.host.read()).lastActions[id]
  expect([last?.text, last?.delivery?.state]).toEqual(['Discuss', 'queued'])
  await turn.nextTurn()
  await Promise.all([releasing, (await starting).finish()])
  expect(turn.events.map(e => e.endsWith('sent with its row'))).toEqual([true, true])
})

test('an Undo of the later of two answers settles while the agent works, and sends the earlier answer with its row', async (_, on) => {
  const turn = turnRunning(on)
  for (const ask of ['Use Node?', 'Use Postgres?']) await turn.record({ kind: 'question', ask, options: ['Yes', 'No'] })
  const [node, postgres] = (await turn.host.read()).ledger.items.map(i => i.id)
  if (!node || !postgres) throw new Error('the questions were not recorded')
  const gap = (turn.host.settleWindowMs * 3) / 5
  await press(turn.host, { action: 'answer', id: node, option: 'Yes' }, false, NO_HOLDS)
  turn.advance(gap)
  await press(turn.host, { action: 'answer', id: postgres, option: 'Yes' }, false, NO_HOLDS)
  turn.advance(gap)

  const openRead = turn.holdReadAfterNextSend()

  const undoing = press(turn.host, { action: 'undo', id: postgres }, false, NO_HOLDS)

  expect([await turn.isSettled(undoing), turn.events]).toEqual([false, []])
  await openRead()
  expect(await turn.isSettled(undoing)).toBe(true)
  expect(turn.events).toEqual(['Re "Use Node?": Yes sent with its row'])
  await turn.nextTurn()
  await undoing
})

test('an Undo that leaves an answer and a Done notice due sends the notice only after the answer, which starts a turn, so it waits', async (_, on) => {
  const turn = turnRunning(on)
  await turn.record({ kind: 'question', ask: 'Use Node?', options: ['Yes', 'No'] })
  await turn.record({ kind: 'task', ask: 'Sign in to npm' })
  await turn.record({ kind: 'question', ask: 'Use Postgres?', options: ['Yes', 'No'] })
  const [node, npm, postgres] = (await turn.host.read()).ledger.items.map(i => i.id)
  if (!node || !npm || !postgres) throw new Error('the rows were not recorded')
  const gap = (turn.host.settleWindowMs * 3) / 5
  await press(turn.host, { action: 'answer', id: node, option: 'Yes' }, false, NO_HOLDS)
  await press(turn.host, { action: 'done', id: npm }, false, NO_HOLDS)
  turn.advance(gap)
  await press(turn.host, { action: 'answer', id: postgres, option: 'Yes' }, false, NO_HOLDS)
  turn.advance(gap)

  const undoing = press(turn.host, { action: 'undo', id: postgres }, false, NO_HOLDS)

  expect(await turn.isSettled(undoing)).toBe(true)
  expect(turn.events).toEqual(['Re "Use Node?": Yes sent with its row'])
  await turn.nextTurn()
  expect(turn.events).toEqual(['Re "Use Node?": Yes sent with its row'])
  const done = (await turn.host.read()).ledger.closed.find(c => c.id === npm)
  expect(done?.how).toBe('done')
  expect(done?.isSentToAgent).toBeUndefined()
})
