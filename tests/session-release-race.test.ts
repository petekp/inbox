import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, startPress, wakeAfterSettle } from '../core/runtime/host-press'
import { recorded } from '../core/runtime/session-presses'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'

test('a Discuss pressed while a held Fix is being sent waits, so the Fix goes with its row and a late refusal marks it Not sent', async () => {
  let clock = 1_000_000
  const scripted = fakeHost(async () => null).host
  let openSave = () => {}
  let isSaveGated = false
  const events: string[] = []
  let failedReason: string | undefined
  let refuseFix = () => {}
  let id = ''
  const host = {
    ...scripted,
    now: () => clock,
    update: async (change: (s: Session) => Session | Promise<Session>) => {
      const next = await scripted.update(change)
      if (isSaveGated) {
        isSaveGated = false
        await new Promise<void>(resolve => (openSave = resolve))
      }
      return next
    },
    deliver: async (s: Session, text: string, deliveryId: string) => {
      const press = text.startsWith('Please address') ? 'Fix' : 'Discuss'
      const delivery = s.lastActions[id]?.delivery
      const isOnRow = delivery !== undefined && 'id' in delivery && delivery.id === deliveryId
      events.push(`${press} sent ${isOnRow ? 'with' : 'without'} its row`)
      if (press === 'Discuss') return { state: 'accepted' as const, queuedId: null }
      await new Promise<void>(resolve => (refuseFix = resolve))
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
  for (let i = 0; i < 100; i++) await Promise.resolve()
  const pressing = press(host, { action: 'discuss', id }, false, NO_HOLDS).then(() => {
    events.push('Discuss pressed')
  })
  for (let i = 0; i < 100; i++) await Promise.resolve()
  const watching = (async () => {
    while (!events.includes('Discuss pressed')) {
      const delivery = (await host.read()).lastActions[id]?.delivery
      if (delivery?.state === 'failed') failedReason = delivery.reason
      await Promise.resolve()
    }
  })()
  openSave()
  for (let i = 0; i < 100; i++) await Promise.resolve()
  refuseFix()
  await Promise.all([releasing, pressing, watching])

  expect(events).toEqual(['Fix sent with its row', 'Discuss sent with its row', 'Discuss pressed'])
  expect(failedReason).toBe('the session was stopped')
})

async function turnRunning() {
  let clock = 1_000_000
  let endTurn = () => {}
  const turnEnds = new Promise<void>(resolve => (endTurn = resolve))
  const events: string[] = []
  const base = fakeHost(async () => null).host
  const host = {
    ...base,
    now: () => clock,
    isDeliveryHeldUntilRun: true,
    deliver: async (_s: Session, text: string) => {
      events.push(`deliver ${text.split('\n')[0]}`)
      await turnEnds
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  const record = async (input: Record<string, unknown>) => {
    await host.update(s => recorded(CLAUDE_CODE, s, 'record', input, clock, TOOL_FIELDS, null).state)
  }
  const isSettled = (pressing: Promise<unknown>) =>
    Promise.race([
      pressing.then(() => true),
      (async () => {
        for (let i = 0; i < 200; i++) await Promise.resolve()
        return false
      })(),
    ])

  return { host, events, record, isSettled, endTurn, advance: (ms: number) => (clock += ms) }
}

test('a Discuss pressed while the agent works, on a finding whose Fix went after its Undo, is saved before the turn ends', async () => {
  const turn = await turnRunning()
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
  const releasing = wakeAfterSettle(turn.host)

  const starting = startPress(turn.host, { action: 'discuss', id }, false, NO_HOLDS)

  expect(await turn.isSettled(starting)).toBe(true)
  const last = (await turn.host.read()).lastActions[id]
  expect([last?.text, last?.delivery?.state]).toEqual(['Discuss', 'queued'])
  turn.endTurn()
  await Promise.all([releasing, (await starting).finish()])
  expect(turn.events.length).toBe(2)
})

test('an Undo of the later of two answers settles while the agent works, and sends the earlier answer', async () => {
  const turn = await turnRunning()
  for (const ask of ['Use Node?', 'Use Postgres?']) await turn.record({ kind: 'question', ask, options: ['Yes', 'No'] })
  const [node, postgres] = (await turn.host.read()).ledger.items.map(i => i.id)
  if (!node || !postgres) throw new Error('the questions were not recorded')
  const gap = (turn.host.settleWindowMs * 3) / 5
  await press(turn.host, { action: 'answer', id: node, option: 'Yes' }, false, NO_HOLDS)
  turn.advance(gap)
  await press(turn.host, { action: 'answer', id: postgres, option: 'Yes' }, false, NO_HOLDS)
  turn.advance(gap)

  const undoing = press(turn.host, { action: 'undo', id: postgres }, false, NO_HOLDS)

  expect(await turn.isSettled(undoing)).toBe(true)
  expect(turn.events).toEqual(['deliver Re "Use Node?": Yes'])
  turn.endTurn()
  await undoing
})
