import { expect } from 'claude-code/testing'
import { choiceId } from '../core/domain/choices'
import { rowVersion } from '../core/domain/preconditions'
import { press } from '../core/runtime/host-press'
import { sessionView } from '../core/view/session-view'
import { NO_HOLDS } from '../core/view/timing'
import type { Session } from '../types'
import { fakeHost } from './session-fake-host'
import { test } from './test-with-timeout'
import { contractSessions } from './view-contract-sessions'

const NOW = 1_000_000
const SETTLE_MS = 1000

async function away() {
  const found = contractSessions(NOW, 'Claude').find(s => s.name.startsWith('agent decided alone'))
  if (!found) throw new Error('no contract session has a choice made alone')
  const fake = fakeHost(async () => 'NONE')
  await fake.host.update(async () => found.session)
  const [choice] = found.session.ledger.overview?.decided ?? []
  if (!choice) throw new Error('the session has no choice')

  return { ...fake, choice, id: choiceId(choice) }
}

const replyOf = (s: Session, id: string) =>
  sessionView(s, NOW, SETTLE_MS, NO_HOLDS).steps.note?.decided.find(c => c.id === id)?.reply

test('a reply to a choice the agent made alone goes out at once with the choice in it, and its line then says what was sent', async () => {
  const { host, delivered, choice, id } = await away()
  expect(replyOf(await host.read(), id)).toMatchObject({ key: { label: 'Change this' }, result: null })

  const taken = {
    ...host,
    deliver: async (_s: Session, text: string) => {
      delivered.push(text)
      return { state: 'accepted' as const, queuedId: null, isInTurn: true }
    },
  }
  await press(taken, { action: 'type', id, text: ' Keep the photos ' }, false, NO_HOLDS)

  expect(delivered).toEqual([
    `About this choice you made without me:\n"${choice.what}"\n\nWhat to do instead: Keep the photos`,
  ])
  expect(replyOf(await host.read(), id)).toEqual({
    key: null,
    result: { text: '✓ Sent: Keep the photos', tone: 'muted' },
  })
})

test('a question about a choice goes out as a question', async () => {
  const { host, delivered, id } = await away()
  await press(host, { action: 'type', id, text: 'Why?' }, false, NO_HOLDS)
  expect(delivered[0]).toContain('My question about it: Why?')
})

test('a reply that could not be sent says why and can be sent again', async () => {
  const { host, id } = await away()
  const failing = { ...host, deliver: async () => ({ state: 'rejected' as const, reason: 'the chat is closed' }) }
  await press(failing, { action: 'type', id, text: 'Keep the photos' }, false, NO_HOLDS)
  expect(replyOf(await host.read(), id)).toMatchObject({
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
