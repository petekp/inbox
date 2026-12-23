import { afterEach, beforeEach, expect, setSystemTime, spyOn, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import type { ReadHooks } from '../src/entry-reads'
import { HerdrProvider } from '../src/herdr-provider'
import { ownStep } from '../src/own-step'
import { placesOn } from '../src/place'
import * as summaries from '../src/provider-summary'
import * as screen from '../src/screen'
import { cutOff, RUNNING_CLOCK } from './cut-off'
import { AGENT } from './fixtures'
import { openPanel, sessionFiles } from './gpui-stand-in'

const NOW = 1_700_000_000_000
const REFRESH_MS = 3_000
let clock = NOW
const later = (ms: number) => setSystemTime(new Date((clock += ms)))

beforeEach(() => {
  clock = NOW
  later(0)
})
afterEach(() => setSystemTime())

function fileAsking(sessionId: string, ask: string): string {
  const base = emptySession()
  const question = {
    ...{ id: 'q1', kind: 'question' as const, label: '1', ask, context: null, options: ['Yes', 'No'] },
    ...{ rec: 'Yes', helps: [], turn: 1, at: NOW - 100, from: 'record' as const },
  }
  const session = { ...base, ledger: { ...base.ledger, items: [question] } }
  const source = { host: 'claude-code' as const, agent: 'Claude', sessionId, terminal: 't1', writtenAt: NOW }
  return JSON.stringify(herdrEnvelope({ ...source, remoteActions: REMOTE_ACTIONS }, session as never))
}

function world(ids: string[], machine = '') {
  const files = new Map(ids.map(id => [`/app/inbox/sessions/${id}.json`, fileAsking(id, `Ship ${id}?`)]))
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async (_: string, args: readonly string[]) => ({
      code: 0,
      stdout: `${files.get(args.at(-1) ?? '')?.length} 42 file`,
      stderr: '',
    }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => NOW,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  const terminals = ids.map(id => ({
    address: `${machine}t-${id}`,
    labels: { [HOME_LABEL]: '/app', [SESSION_LABEL]: id },
    program: { name: 'Claude Code', shell: false },
    state: 'live',
    report: { app: 'claude-code' },
  }))
  provider.syncTerminals(terminals, NOW)
  return {
    publish: (id: string, ask: string) => files.set(`/app/inbox/sessions/${id}.json`, fileAsking(id, ask)),
    refresh: (hooks: ReadHooks = {}) => provider.refresh(RUNNING_CLOCK, true, Date.now(), hooks),
    provider,
    asks: () => provider.list(clock).summaries.flatMap(s => s.asks.map(a => a.title)),
  }
}

const SIX = ['s1', 's2', 's3', 's4', 's5', 's6']
const asksOf = (ids: string[]) => ids.map(id => `Ship ${id}?`)

const CUTS = {
  'parsing its file': () => {
    const parse = JSON.parse
    return spyOn(JSON, 'parse').mockImplementation((text: string) =>
      text.includes('Ship s1?') ? cutOff() : parse(text),
    )
  },
  'building its view': () => {
    const { undrawableReadView } = screen
    return spyOn(screen, 'undrawableReadView').mockImplementation((read, ...rest) =>
      read.envelope.sessionId === 's1' ? cutOff() : undrawableReadView(read, ...rest),
    )
  },
  'taking the terminal controls out of its view': () => {
    const { drawableReadView } = screen
    return spyOn(screen, 'drawableReadView').mockImplementation((read, view) =>
      read.envelope.sessionId === 's1' ? cutOff() : drawableReadView(read, view),
    )
  },
  'making its summary': () => {
    const { summarize } = summaries
    return spyOn(summaries, 'summarize').mockImplementation((entry, now) =>
      entry.sessionId === 's1' ? cutOff() : summarize(entry, now),
    )
  },
}

for (const [work, cut] of Object.entries(CUTS))
  for (const machine of ['', 'box/'])
    test(`a session Herdr cuts off while ${work}${machine && ' from another machine'} holds up no other, and a later refresh shows it`, async () => {
      const { refresh, asks } = world(SIX, machine)
      const cuts = cut()
      try {
        await refresh()
        expect(asks()).toEqual(asksOf(SIX.slice(1)))
      } finally {
        cuts.mockRestore()
      }
      later(REFRESH_MS)
      await refresh()
      expect(asks()).toEqual(asksOf(SIX))
    })

test('no terminal control in a file or a machine name reaches the view a read keeps', async () => {
  const [esc, csi, del] = [27, 155, 127].map(code => String.fromCharCode(code)) as [string, string, string]
  const words = `and \\${'u001B'} in file:///tmp/a%1b%C2%9b`
  const { provider, publish, refresh } = world(['s1'], `b${esc}[1mox/`)
  publish('s1', `Run ${esc}[31mit${csi}2J now${del} ${words}`)
  await refresh()
  const [summary] = provider.list(NOW).summaries
  const view = summary && provider.entryOf(summary.sessionKey)?.view
  const [question] = view?.needsYou.questions ?? []
  expect(question?.title).toBe(`Run it now ${words}`)
  expect(question?.otherMachine?.name).toBe('box')
})

test('a page Herdr cuts off while it hears of a read is told of that read again', async () => {
  const { refresh, asks } = world(['s1'])
  let told = 0
  const held = () => (++told === 1 ? cutOff() : undefined)
  await refresh({ held })
  expect(asks()).toEqual([])
  later(REFRESH_MS)
  await refresh({ held })
  await refresh({ held })

  expect(told).toBe(2)
  expect(asks()).toEqual(['Ship s1?'])
})

test('the open page moves on from a row its agent closed, though Herdr first cut it off as it heard', async () => {
  const { panel, cx, paint } = await openPanel()
  panel.page.apply([{ type: 'select', tab: 'needsYou', id: 'd13', by: 'key' }], cx as never)
  paint()
  const demo = demoSession(NOW, AGENT)
  const closed = { ...demo, ledger: closeItem(demo.ledger, 'd13', { how: 'claude', outcome: 'handled' }, NOW) }
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW + 1 }
  sessionFiles.set('here /app/inbox/sessions/s1.json', JSON.stringify(herdrEnvelope(source, closed)))
  const hearing = spyOn(panel, 'tookRead').mockImplementationOnce(() => cutOff())
  for (const refreshes of [1, 2]) {
    later(REFRESH_MS)
    await panel.scopes.provider.refresh(RUNNING_CLOCK, true, Date.now(), panel.readHooks(cx as never))
    expect(hearing).toHaveBeenCalledTimes(refreshes)
  }
  paint()
  const selected = panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))

  expect(selected).toHaveLength(1)
  expect(selected).not.toContain('d13')
})

test('a file Herdr cuts off each time is tried ever less often, and a new one at once', async () => {
  const { refresh, asks, publish } = world(['s1'])
  const cuts = CUTS['parsing its file']()
  try {
    for (let ms = 0; ms < 60_000; ms += REFRESH_MS) {
      await refresh()
      later(REFRESH_MS)
    }
    expect(cuts.mock.calls.length).toBe(5)
    publish('s1', 'Ship it now?')
    await refresh()
    expect(asks()).toEqual(['Ship it now?'])
  } finally {
    cuts.mockRestore()
  }
})

test('work Herdr starts late is waited for, and an error it throws reaches the caller', async () => {
  let slept = 0
  const late = { sleep: (ms: number) => RUNNING_CLOCK.sleep(slept++ === 0 ? 20 : ms) }

  expect(await ownStep(() => 'done', late)).toEqual({ value: 'done' })
  expect(
    ownStep(() => {
      throw new Error('broken')
    }, RUNNING_CLOCK),
  ).rejects.toThrow('broken')
})
