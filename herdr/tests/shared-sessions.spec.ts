import { NO_WAIT } from './host-tasks'
import { expect, setSystemTime, spyOn, test } from 'bun:test'

import { readSession } from '../../core/remote/herdr-read'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS } from '../../core/view/timing'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { cutOff, RUNNING_CLOCK } from './cut-off'
import * as screen from '../src/screen'
import { SessionStore } from '../src/session-store'
import { openPanel } from './gpui-stand-in'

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

type Listed = { address: string; home?: string }

const terminalAt = ({ address, home }: Listed) => ({
  address,
  labels: { [SESSION_LABEL]: 's1', ...(home === undefined ? {} : { [HOME_LABEL]: home }) },
  program: { name: 'Claude Code', shell: false },
  state: 'live',
  report: { app: 'claude-code' },
})

function app(firstFile: string) {
  let read: (machine: string | null | undefined) => Promise<string | null> = async () => firstFile
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: (_path: string, options?: { on?: string | null }) => read(options?.on),
    writeTextFile: async () => null,
    exec: async (command: string) => ({ code: 0, stdout: command === 'cksum' ? '123 42 file' : '/app', stderr: '' }),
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
  const openPane = (...listed: Listed[]) => {
    const provider = new HerdrProvider(placeOn, () => false, store)
    const list = (...terminals: Listed[]) => provider.syncTerminals(terminals.map(terminalAt), now)
    list(...(listed.length > 0 ? listed : [{ address: 't1', home: '/app' }]))
    const heard: string[] = []
    return {
      provider,
      heard,
      list,
      refresh: () =>
        provider.refresh(NO_WAIT, true, now, {
          held: () => void heard.push('held'),
          changed: () => void heard.push('changed'),
        }),
      asks: () => provider.list(now).summaries.flatMap(s => s.asks.map(a => a.title)),
      heldRead: () => provider.entryOf(KEY)?.held.read,
    }
  }

  return { openPane, readsGive: (next: typeof read) => (read = next) }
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

test('two inbox panes of the look share each session', async () => {
  const { panel, cx } = await openPanel()
  const { default: Inbox } = await import('../src/main')
  const second = new Inbox()
  second.init(undefined, cx as never)
  second.render(cx as never)
  const stored = panel.scopes.provider.entryOf(KEY)?.stored

  expect(stored?.held.read?.is).toBe('read')
  expect(second.scopes.provider.entryOf(KEY)?.stored).toBe(stored)
})

test('a pane opened after a label first named a session’s app home shows what was read before it', async () => {
  const { openPane } = app(fileAsking('Ship it?'))
  const first = openPane({ address: 'm2/t1' })
  await first.refresh()
  first.list({ address: 'm2/t1', home: '/app' })
  const second = openPane({ address: 'm2/t1', home: '/app' })

  expect(second.asks()).toEqual(['Ship it?'])
  await second.refresh()
  expect([first.asks(), second.asks()]).toEqual([['Ship it?'], ['Ship it?']])
})

test('two machines that run the same session id each show their own file', async () => {
  const { openPane, readsGive } = app(fileAsking('Ship it?'))
  readsGive(async machine => fileAsking(`Ship it on ${machine}?`))
  const pane = openPane({ address: 'm2/t1', home: '/app' }, { address: 'm3/t1', home: '/app' })
  await pane.refresh()
  await pane.refresh()

  expect(pane.asks().sort()).toEqual(['Ship it on m2?', 'Ship it on m3?'])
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
  pressing.provider.summarizePressed()
  expect([pressing.asks(), other.asks()]).toEqual([[], ['Ship it?']])
})

for (const duration of [3_000, 20_000, 40_000, 60_000]) {
  test(`two panes recover with a single pane after ${duration}ms of interrupted reads`, async () => {
    const single = app(fileAsking('Ship?')).openPane()
    const shared = app(fileAsking('Ship?'))
    const panes = [single, shared.openPane(), shared.openPane()]
    const read = () => Promise.all(panes.map(p => p.provider.refresh(RUNNING_CLOCK, true, Date.now(), {})))
    let elapsed = 0
    try {
      const builds = spyOn(screen, 'undrawableReadView').mockImplementation(() => cutOff())
      try {
        for (; elapsed < duration; elapsed += 3000) {
          setSystemTime(now + elapsed)
          await read()
        }
        expect(panes.map(p => p.asks())).toEqual([[], [], []])
      } finally {
        builds.mockRestore()
      }
      for (; elapsed <= duration + 63_000; elapsed += 3000) {
        setSystemTime(now + elapsed)
        await read()
        expect(panes.map(p => p.asks())).toEqual(panes.map(() => single.asks()))
        if (single.asks().length) break
      }
      expect(single.asks()).toEqual(['Ship?'])
    } finally {
      setSystemTime()
    }
  })
}

test('deleting an interrupted file lets its replacement show on the next read', async () => {
  const source = fileAsking('Try again?')
  const { openPane, readsGive } = app(source)
  const pane = openPane()
  const read = () => pane.provider.refresh(RUNNING_CLOCK, true, Date.now(), {})
  const builds = spyOn(screen, 'undrawableReadView').mockImplementation(() => cutOff())
  try {
    await read()
    expect(pane.asks()).toEqual([])
  } finally {
    builds.mockRestore()
  }
  readsGive(async () => null)
  await read()
  expect(pane.heldRead()?.is).toBe('missing')
  readsGive(async () => source)
  await read()
  expect(pane.asks()).toEqual(['Try again?'])
})

test('a pane that is replaced while building a shared view cannot publish it to the surviving pane', async () => {
  const { openPane } = app(fileAsking('Original?'))
  const survivor = openPane()
  await survivor.refresh()
  const entry = survivor.provider.entryOf(KEY)
  if (!entry) throw new Error('the pane lost its session')
  const { stored } = entry
  let current = true
  const clock = {
    ...NO_WAIT,
    sleep: async () => {
      current = false
    },
  }
  const next = readSession(fileAsking('Replacement?'))
  await stored.endRead(
    stored.startRead(),
    next,
    clock,
    () => stored.held.read,
    () => current,
  )
  expect(stored.view?.needsYou.questions.map(row => row.title)).toEqual(['Original?'])
})

test('a pane hears the replacement file before it reports the updated summary', async () => {
  const first = app(fileAsking('Earlier?')).openPane()
  const second = app(fileAsking('Now?')).openPane()
  await second.refresh()
  const newer = second.provider.entryOf(KEY)?.stored
  const current = first.provider.entryOf(KEY)?.stored
  if (!newer || !current) throw new Error('the session was not listed')
  const shown: string[] = []
  await first.provider.refresh(NO_WAIT, true, now, {
    held: () => {
      shown.push(...(current.view?.needsYou.questions.map(row => row.title) ?? []))
      if (shown.length === 1) current.startFrom(newer)
    },
  })
  expect(shown).toEqual(['Earlier?', 'Now?'])
  expect(first.asks()).toEqual(['Now?'])
})
