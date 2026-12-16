import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { noteDelivery, pressSending, rowsOfDelivery, takeConsent } from '../hooks/mod/mod-consent'
import { sessionState } from '../hooks/mod/mod-state'
import type { Mod } from '../hooks/mod/mod-ports'
import { emptySession } from '../core/view/session-files'
import type { Session } from '../types'

const openPress = () => {
  let release = () => {}
  const m = {
    atoms: { session: { read: async () => emptySession() } },
    clock: { sleep: () => new Promise<void>(resolve => (release = resolve)) },
  } as unknown as Pick<Mod, 'atoms' | 'clock'>
  return { m, release: () => release() }
}

const sentFor = (row: string, deliveryId: string): Session => ({
  ...emptySession(),
  sent: [
    {
      text: 'Re "Use Node?": Yes',
      press: { id: row, action: 'answer' },
      at: 1,
      row,
      queuedId: null,
      pressedAt: 1,
      deliveryId,
      phase: 'attempting',
    },
  ],
})

test('after a stop, a message held for its Undo takes the act of the press on its row', async () => {
  sessionState.isSendHeld = true
  const { m, release } = openPress()
  const pressing = pressSending(m, { kind: 'mark', rowId: 'i1' }, async started => {
    started(7)
    return true
  })
  await Promise.resolve()

  const act = takeConsent('attempt-1', rowsOfDelivery(sentFor('i1', 'attempt-1'), 'attempt-1'))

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

  const heldAct = takeConsent('attempt-2', rowsOfDelivery(sentFor('i1', 'attempt-2'), 'attempt-2'))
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
