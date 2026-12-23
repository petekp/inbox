import { NO_WAIT } from './host-tasks'
import { expect, test } from 'bun:test'

import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { SessionStore } from '../src/session-store'

const now = 1_700_000_000_000
const KEY = 'herdr:local:s1'

function fileAsking(ask: string): string {
  const base = emptySession()
  const question = {
    ...{ id: 'q1', kind: 'question' as const, label: '1', ask, context: null, options: ['Yes', 'No'] },
    ...{ rec: 'Yes', helps: [], turn: 1, at: now - 100, from: 'record' as const },
  }
  const session = { ...base, ledger: { ...base.ledger, items: [question] } }
  const source = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's1', terminal: 't1', writtenAt: now }
  return JSON.stringify(herdrEnvelope({ ...source, remoteActions: REMOTE_ACTIONS }, session as never))
}

function app(firstFile: string) {
  let read = async () => firstFile
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: () => read(),
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const store = new SessionStore()
  const placeOn = placesOn(calls, io, () => io)
  const openPane = () => {
    const provider = new HerdrProvider(placeOn, () => false, store)
    const program = { name: 'Claude Code', shell: false }
    const labels = { [SESSION_LABEL]: 's1', [HOME_LABEL]: '/app' }
    provider.syncTerminals([{ address: 't1', labels, program, state: 'live', report: { app: 'claude-code' } }], now)
    const heard: string[] = []
    return {
      provider,
      heard,
      refresh: () =>
        provider.refresh(NO_WAIT, true, now, {
          held: () => void heard.push('held'),
          changed: () => void heard.push('changed'),
        }),
      asks: () => provider.list(now).summaries.flatMap(s => s.asks.map(a => a.title)),
      heldRead: () => provider.entryOf(KEY)?.held.read,
    }
  }

  return { openPane, readsGive: (next: () => Promise<string>) => (read = next) }
}

test('a pane opened after another read a session shows it before a read of its own, from the same copy', async () => {
  const { openPane } = app(fileAsking('Ship it?'))
  const first = openPane()
  await first.refresh()
  const second = openPane()

  expect(second.asks()).toEqual(['Ship it?'])
  expect(second.provider.list(now).unread).toEqual([])
  expect(second.heldRead()).toBe(first.heldRead())
})

test('each pane hears once of a change, whichever pane read it', async () => {
  const { openPane, readsGive } = app(fileAsking('Ship it?'))
  const [first, second] = [openPane(), openPane()]
  await first.refresh()
  await second.refresh()
  readsGive(async () => fileAsking('Ship it today?'))
  first.heard.length = 0
  second.heard.length = 0
  await first.refresh()
  await first.refresh()
  await second.refresh()
  await second.refresh()

  expect(first.heard).toEqual(['held', 'changed'])
  expect(second.heard).toEqual(['held', 'changed'])
  expect(second.asks()).toEqual(['Ship it today?'])
})

test('two panes that read a change at once keep one copy of it', async () => {
  const { openPane } = app(fileAsking('Ship it?'))
  const [first, second] = [openPane(), openPane()]
  await Promise.all([first.refresh(), second.refresh()])

  expect(second.heldRead()).toBe(first.heldRead())
  expect([first.asks(), second.asks()]).toEqual([['Ship it?'], ['Ship it?']])
})

test('a read that never ends, as in a pane that closed, holds up no other pane', async () => {
  const { openPane, readsGive } = app(fileAsking('Ship it?'))
  const [closing, open] = [openPane(), openPane()]
  readsGive(() => new Promise(() => undefined))
  void closing.refresh()
  readsGive(async () => fileAsking('Ship it?'))
  await open.refresh()

  expect(open.asks()).toEqual(['Ship it?'])
})

test('an older read that ends after a newer one changes nothing in either pane', async () => {
  const { openPane, readsGive } = app(fileAsking('Ship it?'))
  const [slow, quick] = [openPane(), openPane()]
  let endSlow: (text: string) => void = () => undefined
  readsGive(() => new Promise(resolve => (endSlow = resolve)))
  const isSlowRead = slow.refresh()
  readsGive(async () => fileAsking('Ship it today?'))
  await quick.refresh()
  endSlow(fileAsking('Ship it?'))
  await isSlowRead

  expect([slow.asks(), quick.asks()]).toEqual([['Ship it today?'], ['Ship it today?']])
})

test('a press drawn applied in one pane shows in no other', async () => {
  const { openPane } = app(fileAsking('Ship it?'))
  const [pressing, other] = [openPane(), openPane()]
  await pressing.refresh()
  await other.refresh()
  const entry = pressing.provider.entryOf(KEY)
  if (!entry) throw new Error('expected the session')
  const press = { action: 'dismiss' as const, id: 'q1' }
  const options = { effects: [], label: 'Dismiss', kind: 'mark' as const, sender: 'scoped' as const, uiPressId: 1 }
  const sent = pressing.provider.send(entry, press, { holds: NO_HOLDS, when: [] }, options)

  expect(sent.is).toBe('sent')
  expect([pressing.asks(), other.asks()]).toEqual([[], ['Ship it?']])
})
