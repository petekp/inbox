import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { noteDelivery, pressSending, rowsOfDelivery, takeConsent } from '../hooks/mod/mod-consent'
import { sessionState } from '../hooks/mod/mod-state'
import type { Mod } from '../hooks/mod/mod-ports'
import { emptySession } from '../core/view/session-files'
import { recordPress } from '../core/view/pressed'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { recorded } from '../core/runtime/session-presses'
import { CLAUDE_CODE } from '../core/domain/model-text'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import { NO_HOLDS } from '../core/view/timing'
import { fakeHost } from './session-fake-host'
import type { Session } from '../types'

const openPress = () => {
  let release = () => {}
  const m = {
    atoms: { session: { read: async () => emptySession() } },
    clock: { sleep: () => new Promise<void>(resolve => (release = resolve)) },
  } as unknown as Pick<Mod, 'atoms' | 'clock'>
  return { m, release: () => release() }
}

const releasedOn = (row: string, deliveryId: string): Session => {
  const answered = recordPress('mark', 'answer', 'Yes', { now: 1, turnsStarted: 0 })
  const message = 'Re "Use Node?": Yes'
  return {
    ...emptySession(),
    lastActions: { [row]: { ...answered, delivery: { state: 'queued', message, id: deliveryId, sentAt: 2 } } },
  }
}

test('after a stop, a message held for its Undo takes the act of the press on its row', async () => {
  sessionState.isSendHeld = true
  const { m, release } = openPress()
  const pressing = pressSending(m, { kind: 'mark', rowId: 'i1' }, async started => {
    started(7)
    return true
  })
  await Promise.resolve()

  const act = takeConsent('attempt-1', rowsOfDelivery(releasedOn('i1', 'attempt-1'), 'attempt-1'))

  expect(act?.words).toBe('Pressed a button or sent a reply in the inbox pane')
  act?.settled()
  release()
  await pressing
  sessionState.isSendHeld = false
})

test('after a stop, a held message on a row leaves the act of a press there that sent its own message at once', async () => {
  sessionState.isSendHeld = true
  const sending = openPress()
  const holding = openPress()
  const sent = pressSending(sending.m, { kind: 'talk', rowId: 'i1' }, async started => {
    started(8)
    noteDelivery(8, 'i1', 'explain-1')
    return true
  })
  const held = pressSending(holding.m, { kind: 'mark', rowId: 'i1' }, async started => {
    started(9)
    return true
  })
  await Promise.resolve()

  const heldAct = takeConsent('attempt-2', rowsOfDelivery(releasedOn('i1', 'attempt-2'), 'attempt-2'))
  const sentAct = takeConsent('explain-1', ['i1'])

  expect(heldAct).not.toBeNull()
  expect(sentAct).not.toBeNull()
  heldAct?.settled()
  sentAct?.settled()
  sending.release()
  holding.release()
  await Promise.all([sent, held])
  sessionState.isSendHeld = false
})

test('after a stop, answers released together take the act of the press on the later answer', async () => {
  sessionState.isSendHeld = true
  let clock = 1_000_000
  const sent: [string, string | null][] = []
  const scripted = fakeHost(async () => null).host
  const host = {
    ...scripted,
    now: () => clock,
    deliver: async (s: Session, text: string, deliveryId: string) => {
      const act = takeConsent(deliveryId, rowsOfDelivery(s, deliveryId))
      sent.push([text, act?.words ?? null])
      act?.settled()
      return { state: 'accepted' as const, queuedId: null }
    },
  }
  for (const ask of ['Use Node?', 'Use Postgres?'])
    await host.update(
      s =>
        recorded(CLAUDE_CODE, s, 'record', { kind: 'question', ask, options: ['Yes', 'No'] }, clock, TOOL_FIELDS, null)
          .state,
    )
  const [node, postgres] = (await host.read()).ledger.items.map(i => i.id)
  if (!node || !postgres) throw new Error('the questions were not recorded')
  await press(host, { action: 'answer', id: node, option: 'Yes' }, false, NO_HOLDS)
  clock += 3_000
  const { m, release } = openPress()
  let answered = () => {}
  const isAnswered = new Promise<void>(resolve => (answered = resolve))
  const pressing = pressSending(m, { kind: 'mark', rowId: postgres }, async started => {
    started(11)
    await press(host, { action: 'answer', id: postgres, option: 'Yes' }, false, NO_HOLDS)
    answered()
    return true
  })
  await isAnswered
  clock += host.settleWindowMs
  await wakeAfterSettle(host)

  expect(sent).toEqual([
    ['Re "Use Node?": Yes\nRe "Use Postgres?": Yes', 'Pressed a button or sent a reply in the inbox pane'],
  ])
  release()
  await pressing
  sessionState.isSendHeld = false
})
