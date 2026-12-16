import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { endUndoneActs, notePress, pressSending, pressesOfDelivery, takeConsent } from '../hooks/mod/mod-consent'
import { sessionState } from '../hooks/mod/mod-state'
import type { Mod } from '../hooks/mod/mod-ports'
import { emptySession } from '../core/view/session-files'
import { recordPress } from '../core/view/pressed'
import type { Session } from '../types'

const ACT_WORDS = 'Pressed a button or sent a reply in the inbox pane'

const openPress = () => {
  let release = () => {}
  const m = {
    atoms: { session: { read: async () => emptySession() } },
    clock: { sleep: () => new Promise<void>(resolve => (release = resolve)) },
  } as unknown as Pick<Mod, 'atoms' | 'clock'>
  return { m, release: () => release() }
}

const heldPress = (pressId: number, rowId: string, at: number) => {
  const { m, release } = openPress()
  let isEnded = false
  const pressing = pressSending(m, { kind: 'mark', rowId, isUndo: false }, async started => {
    started(pressId)
    notePress(pressId, rowId, at, null)
    return true
  }).then(() => {
    isEnded = true
  })
  return { release, pressing, isEnded: () => isEnded }
}

const releasedOn = (row: string, deliveryId: string, at: number): Session => {
  const answered = recordPress('mark', 'answer', 'Yes', { now: at, turnsStarted: 0 })
  const message = 'Re "Use Node?": Yes'
  return {
    ...emptySession(),
    lastActions: { [row]: { ...answered, delivery: { state: 'queued', message, id: deliveryId, sentAt: at + 1 } } },
  }
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

test('after a stop, a message held for its Undo takes the act of the press on its row', async () => {
  sessionState.isSendHeld = true
  const held = heldPress(7, 'i1', 1)
  await Promise.resolve()

  const act = takeConsent('attempt-1', pressesOfDelivery(releasedOn('i1', 'attempt-1', 1), 'attempt-1'))

  expect(act?.words).toBe(ACT_WORDS)
  act?.settled()
  held.release()
  await held.pressing
  sessionState.isSendHeld = false
})

test('after a stop, a held message on a row leaves the act of a press there that sent its own message at once', async () => {
  sessionState.isSendHeld = true
  const sending = openPress()
  const sent = pressSending(sending.m, { kind: 'talk', rowId: 'i1', isUndo: false }, async started => {
    started(8)
    notePress(8, 'i1', 1, 'explain-1')
    return true
  })
  const held = heldPress(9, 'i1', 2)
  await Promise.resolve()

  const heldAct = takeConsent('attempt-2', pressesOfDelivery(releasedOn('i1', 'attempt-2', 2), 'attempt-2'))
  const sentAct = takeConsent('explain-1', [])

  expect(heldAct).not.toBeNull()
  expect(sentAct).not.toBeNull()
  heldAct?.settled()
  sentAct?.settled()
  sending.release()
  held.release()
  await Promise.all([sent, held.pressing])
  sessionState.isSendHeld = false
})

test('after a stop, a message that carries two held presses takes the act of the newer one', async () => {
  sessionState.isSendHeld = true
  const older = heldPress(11, 'i1', 1)
  const newer = heldPress(12, 'i2', 3_000)
  await Promise.resolve()

  const act = takeConsent('attempt-3', [
    { id: 'i1', at: 1 },
    { id: 'i2', at: 3_000 },
  ])
  act?.settled()
  await settle()

  expect(newer.isEnded()).toBe(true)
  expect(older.isEnded()).toBe(false)
  older.release()
  await Promise.all([older.pressing, newer.pressing])
  sessionState.isSendHeld = false
})

test('after a stop, an Undo ends the act of the press it undid, and a later message on its row gets no act from it', async () => {
  sessionState.isSendHeld = true
  const held = heldPress(13, 'i1', 1)
  await Promise.resolve()

  const fromHerdr = takeConsent('herdr-1', [{ id: 'i1', at: 4_000 }])
  endUndoneActs('i1')
  await settle()

  expect(fromHerdr).toBeNull()
  expect(held.isEnded()).toBe(true)
  sessionState.isSendHeld = false
})
