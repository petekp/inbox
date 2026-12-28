import { expect } from 'claude-code/testing'
import { choiceId } from '../core/domain/choices'
import { rowVersion } from '../core/domain/preconditions'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import type { SendOutcome } from '../core/runtime/session-presses'
import { lastActionKey, sessionView } from '../core/view/session-view'
import { stepsKeyRows, stepsSelected } from '../core/view/steps-keys'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import { SENDING, withUnshownReplies } from '../core/view/unshown-press'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { test } from './test-with-timeout'
import { contractSessions } from './view-contract-sessions'

const NOW = 1_000_000

async function away(answer: SendOutcome = { state: 'accepted', queuedId: null, isInTurn: true }) {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')
  const clock = { now: NOW }
  const delivered: string[] = []
  const host = {
    ...fakeHost(async () => 'NONE').host,
    now: () => clock.now,
    settleWindowMs: SETTLED_MS,
    deliver: async (_s: Session, text: string) => {
      delivered.push(text)
      return answer
    },
  }
  await host.update(async () => found.session)
  const [choice] = found.session.ledger.overview?.decided ?? []
  if (!choice) throw new Error('the session has no choice')
  const id = choiceId(choice)
  const view = async () => sessionView(await host.read(), clock.now, SETTLED_MS, NO_HOLDS)
  const reply = async () => (await view()).steps.note?.decided.find(c => c.id === id)?.reply
  const settle = async () => {
    clock.now += SETTLED_MS + 1
    await wakeAfterSettle(host)
  }

  return { host, delivered, choice, id, view, reply, settle }
}

test('a reply to a choice the agent made alone waits for Cancel, then goes out with the choice in it, and its line says what was sent', async () => {
  const { host, delivered, choice, id, reply, settle } = await away()
  expect(await reply()).toMatchObject({ key: { label: 'Change this' }, result: null })

  await press(host, { action: 'type', id, text: ' Keep the photos ' }, false, NO_HOLDS)
  expect(delivered).toEqual([])
  expect(await reply()).toMatchObject({
    key: { label: 'Cancel', press: { action: 'undo', id } },
    result: { text: 'Sending: Keep the photos', tone: 'muted' },
  })

  await settle()
  expect(delivered).toEqual([
    `About this choice you made without me:\n"${choice.what}"\n\nWhat to do instead: Keep the photos`,
  ])
  expect(await reply()).toEqual({ key: null, result: { text: '✓ Sent: Keep the photos', tone: 'muted' } })
})

test('a reply to a choice draws Cancel in its place from the press on, and pressable once the host has it', async () => {
  const { host, id, view } = await away()
  const out = {
    pressId: 1,
    rowId: id,
    tab: 'overview',
    action: 'type',
    isReply: true,
    by: 'key',
    at: NOW,
    lastBefore: lastActionKey(await view(), id),
  } as const
  const drawn = async () =>
    withUnshownReplies(await view(), { 1: out }).steps.note?.decided.find(c => c.id === id)?.reply
  expect(await drawn()).toMatchObject({ key: { label: 'Cancel', isOut: true }, result: { text: SENDING } })

  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  const held = await drawn()
  expect(held?.key?.label).toBe('Cancel')
  expect(held?.key?.isOut).toBeUndefined()
})

test('a choice keeps the selection after the reply to it went out', async () => {
  const { host, id, view, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  const targets = stepsKeyRows(await view(), () => false, true)

  expect(stepsSelected(targets, id)).toEqual({ id, keys: [] })
})

test('Cancel takes back a reply to a choice, and the choice offers Change this again', async () => {
  const { host, delivered, id, reply, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await press(host, { action: 'undo', id }, false, NO_HOLDS)
  await settle()

  expect(delivered).toEqual([])
  expect(await reply()).toMatchObject({ key: { label: 'Change this' }, result: null })
})

test('a choice the person has seen stays on the page until their reply to it has gone out', async () => {
  const { host, choice, id, reply, settle } = await away()
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await host.update(async s => {
    const o = s.ledger.overview
    if (o === null) throw new Error('the session has no Status')

    return {
      ...s,
      presence: { ...s.presence, back: null },
      ledger: { ...s.ledger, overview: { ...o, decidedSeenAt: choice.at } },
    }
  })
  expect((await reply())?.result?.text).toBe('Sending: Keep the photos')

  await settle()
  expect(await reply()).toBeUndefined()
})

test('a question about a choice goes out as a question', async () => {
  const { host, delivered, id, settle } = await away()
  await press(host, { action: 'type', id, text: 'Why?' }, false, NO_HOLDS)
  await settle()
  expect(delivered[0]).toContain('My question about it: Why?')
})

test('a reply that could not be sent says why and can be sent again', async () => {
  const { host, id, reply, settle } = await away({ state: 'rejected', reason: 'the chat is closed' })
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  await settle()
  expect(await reply()).toMatchObject({
    key: { label: 'Change this' },
    result: { text: 'Not sent: the chat is closed', tone: 'error' },
  })
})

test('a choice the agent no longer lists takes no reply, and its row version changes', async () => {
  const { host, delivered, id } = await away()
  const listed = await host.read()
  await host.update(async s => {
    const { overview } = s.ledger
    return { ...s, ledger: { ...s.ledger, overview: overview && { ...overview, decided: [] } } }
  })
  await press(host, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  expect(delivered).toEqual([])
  expect(rowVersion(await host.read(), id)).not.toBe(rowVersion(listed, id))
})
