import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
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
