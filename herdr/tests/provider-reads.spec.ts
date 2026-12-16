import { NO_WAIT } from './host-tasks'
import { expect, test } from 'bun:test'

import { HERDR_FORMAT } from '../../core/remote/herdr'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { parentsIn } from '../../core/remote/hc-terminals'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { buildScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { degradedBanners } from '../src/draw-scoped-tree'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'

const now = 1_700_000_000_000
const FILE = '/app/inbox/sessions/s1.json'

function providerOver(files: Map<string, string>, sumOf: (path: string) => string = () => '') {
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async (_command: string, args: readonly string[]) => ({
      code: 0,
      stdout: sumOf(args.at(-1) ?? ''),
      stderr: '',
    }),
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
  return new HerdrProvider(placesOn(calls, io, () => io))
}

const agent = (address: string, labels: Record<string, string>) => ({
  address,
  labels: { [HOME_LABEL]: '/app', ...labels },
  program: { name: 'Claude Code', shell: false },
  state: 'live',
  report: { app: 'claude-code' },
})

function fileWithQuestion(): string {
  const base = emptySession()
  const question = {
    ...{ id: 'q1', kind: 'question' as const, label: '1', ask: 'Ship it?', context: null, options: ['Yes', 'No'] },
    ...{ rec: 'Yes', helps: [], turn: 1, at: now - 100, from: 'record' as const },
  }
  const session = { ...base, ledger: { ...base.ledger, items: [question] } }
  const source = { host: 'claude-code' as const, agent: 'Claude', sessionId: 's1', terminal: 't1', writtenAt: now }
  return JSON.stringify(herdrEnvelope({ ...source, remoteActions: REMOTE_ACTIONS }, session as never))
}

const newerFile = () => JSON.stringify({ ...JSON.parse(fileWithQuestion()), format: HERDR_FORMAT + 1 })

function allOf(provider: HerdrProvider) {
  const list = provider.list(now)
  const view = buildScopedView({
    summaries: list.summaries,
    scope: { kind: 'all' },
    degradedSources: list.degraded,
    unreadSessionKeys: list.unread,
  })
  return { list, view }
}

test('a session whose file turns to a newer format keeps its last question and blocks the all-clear', async () => {
  const files = new Map([[FILE, fileWithQuestion()]])
  const provider = providerOver(files)
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)
  expect(allOf(provider).view.asks).toHaveLength(1)

  files.set(FILE, newerFile())
  await provider.refresh(NO_WAIT, false, now + 10)
  const { list, view } = allOf(provider)

  expect(view.asks.map(a => a.ask.title)).toEqual(['Ship it?'])
  expect(list.degraded).toMatchObject([{ cause: 'unreadable', affectedSessionKeys: ['herdr:local:s1'] }])
  expect(view.canSayNothingNeeded).toBe(false)
  expect(degradedBanners(view)[0]?.lead).toBe("Can't read 1 session.")

  files.set(FILE, fileWithQuestion())
  await provider.refresh(NO_WAIT, false, now + 20)
  expect(allOf(provider).list.degraded).toEqual([])
})

test('a session whose first file is in a newer format blocks the all-clear', async () => {
  const provider = providerOver(new Map([[FILE, newerFile()]]))
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)

  expect(allOf(provider).view.canSayNothingNeeded).toBe(false)
})

test('a child whose inbox.parent names a session no one knows sits under its fleet.parent', () => {
  const provider = providerOver(new Map())
  provider.syncTerminals(
    [
      agent('t1', { [SESSION_LABEL]: 's1', 'inbox.role': 'meta-coordinator' }),
      agent('t2', { [SESSION_LABEL]: 's2', 'inbox.parent': 'herdr:local:gone', 'fleet.parent': 't1' }),
    ],
    now,
  )

  const child = provider.list(now).summaries.find(s => s.sessionKey === 'herdr:local:s2')
  expect(child?.explicitParentKey).toBe('herdr:local:s1')
})

test('a session labeled while its shell is in front is read once its program starts', async () => {
  const provider = providerOver(new Map([[FILE, fileWithQuestion()]]))
  const atShell = { ...agent('t1', { [SESSION_LABEL]: 's1' }), program: { name: 'zsh', shell: true }, report: null }
  provider.syncTerminals([atShell], now)
  await provider.refresh(NO_WAIT, true, now)
  expect(allOf(provider).view.asks).toHaveLength(0)

  expect(provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now + 10)).toEqual(['herdr:local:s1'])
  await provider.refresh(NO_WAIT, true, now + 10)

  expect(allOf(provider).view.asks.map(a => a.ask.title)).toEqual(['Ship it?'])
})

test('a refresh that only marks a session unreadable or not reading presses, or clears either, changes the view', async () => {
  const files = new Map([[FILE, fileWithQuestion()]])
  const provider = providerOver(files)
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)
  const notTakingPresses = JSON.stringify({ ...JSON.parse(fileWithQuestion()), isNotTakingPresses: true })

  for (const [at, text] of [newerFile(), fileWithQuestion(), notTakingPresses, fileWithQuestion()].entries()) {
    files.set(FILE, text)
    expect(await provider.refresh(NO_WAIT, false, now + at + 1)).toBe(true)
  }
})

test('a session whose file stays torn keeps its last question as unreadable and blocks the all-clear', async () => {
  const files = new Map([[FILE, fileWithQuestion()]])
  const provider = providerOver(files)
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)

  files.set(FILE, fileWithQuestion().slice(0, 40))
  await provider.refresh(NO_WAIT, false, now + 10)
  const { list, view } = allOf(provider)

  expect(view.asks.map(a => a.ask.title)).toEqual(['Ship it?'])
  expect(list.degraded).toMatchObject([{ cause: 'unreadable', affectedSessionKeys: ['herdr:local:s1'] }])
  expect(view.canSayNothingNeeded).toBe(false)
})

test('a session with nothing to ask whose file turns torn blocks the all-clear', async () => {
  const empty = JSON.stringify({ ...JSON.parse(fileWithQuestion()), session: emptySession() })
  const files = new Map([[FILE, empty]])
  const provider = providerOver(files)
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)
  expect(allOf(provider).view.canSayNothingNeeded).toBe(true)

  files.set(FILE, empty.slice(0, 40))
  await provider.refresh(NO_WAIT, false, now + 10)
  expect(allOf(provider).view.canSayNothingNeeded).toBe(false)
})

test('a session whose first file stays torn is unreadable, not still reading', async () => {
  const provider = providerOver(new Map([[FILE, fileWithQuestion().slice(0, 40)]]))
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)
  const { list, view } = allOf(provider)

  expect(list.unread).toEqual([])
  expect(list.degraded).toMatchObject([{ cause: 'unreadable', affectedSessionKeys: ['herdr:local:s1'] }])
  expect(view.canSayNothingNeeded).toBe(false)
})

test('a session on another machine that leaves the terminal list and comes back with the same file is read again', async () => {
  const files = new Map([[FILE, fileWithQuestion()]])
  const provider = providerOver(files, path => `123 42 ${path}\n`)
  const remote = agent('m2/t1', { [SESSION_LABEL]: 's1' })
  provider.syncTerminals([remote], now)
  await provider.refresh(NO_WAIT, false, now)
  expect(allOf(provider).view.asks).toHaveLength(1)

  provider.syncTerminals([], now + 10)
  provider.syncTerminals([remote], now + 20)
  await provider.refresh(NO_WAIT, true, now + 20)

  expect(allOf(provider).list.unread).toEqual([])
  expect(allOf(provider).view.asks.map(a => a.ask.title)).toEqual(['Ship it?'])
})

test('a file on another machine that goes missing and comes back unchanged is read again', async () => {
  const files = new Map([[FILE, fileWithQuestion()]])
  const kept = files.get(FILE) ?? ''
  const provider = providerOver(files, path => (files.has(path) ? `123 42 ${path}\n` : ''))
  provider.syncTerminals([agent('m2/t1', { [SESSION_LABEL]: 's1' })], now)
  await provider.refresh(NO_WAIT, false, now)

  files.delete(FILE)
  await provider.refresh(NO_WAIT, true, now + 10)
  expect(allOf(provider).view.asks).toHaveLength(0)

  files.set(FILE, kept)
  await provider.refresh(NO_WAIT, true, now + 20)
  expect(allOf(provider).view.asks.map(a => a.ask.title)).toEqual(['Ship it?'])
})

test('a child whose inbox.parent names a terminal back at its shell sits under its fleet.parent, where its asks go', () => {
  const provider = providerOver(new Map())
  const atShell = { ...agent('t1', { [SESSION_LABEL]: 's1' }), program: { name: 'zsh', shell: true }, report: null }
  provider.syncTerminals(
    [
      atShell,
      agent('t5', { [SESSION_LABEL]: 's5', 'inbox.role': 'coordinator' }),
      agent('t2', { [SESSION_LABEL]: 's2', 'inbox.parent': 't1', 'fleet.parent': 't5' }),
    ],
    now,
  )

  const child = provider.list(now).summaries.find(s => s.sessionKey === 'herdr:local:s2')
  expect(child?.explicitParentKey).toBe('herdr:local:s5')
})

test('routing a child’s asks and the session tree pick the same parent from one terminal record', () => {
  const inEditor = (status: unknown, report: unknown) => ({
    ...agent('t1', { [SESSION_LABEL]: 's1' }),
    ...{ program: { name: 'vim', shell: false, agent: false }, status, report },
  })
  for (const { parentTerminal, parent } of [
    { parentTerminal: inEditor({ app: 'claude-code', state: 'idle' }, undefined), parent: 't1' },
    { parentTerminal: inEditor('idle', { app: 'claude-code' }), parent: 't1' },
    { parentTerminal: inEditor(null, null), parent: 't5' },
  ]) {
    const child = agent('t2', { [SESSION_LABEL]: 's2', 'inbox.parent': 't1', 'fleet.parent': 't5' })
    const listed = [parentTerminal, agent('t5', { [SESSION_LABEL]: 's5', 'inbox.role': 'coordinator' }), child]
    const provider = providerOver(new Map())
    provider.syncTerminals(listed, now)

    expect(parentsIn(listed, 't2')(child)).toBe(parent)
    expect(provider.list(now).summaries.find(s => s.sessionKey === 'herdr:local:s2')?.explicitParentKey).toBe(
      parent === 't1' ? 'herdr:local:s1' : 'herdr:local:s5',
    )
  }
})

test('a session resumed in a new terminal sits where it runs, whatever order Herdr lists its old terminal in', () => {
  const oldAtShell = { ...agent('t1', { [SESSION_LABEL]: 's5' }), program: { name: 'zsh', shell: true }, report: null }
  const resumed = agent('t5', { [SESSION_LABEL]: 's5', 'inbox.role': 'coordinator' })
  const child = agent('t2', { [SESSION_LABEL]: 's2', 'fleet.parent': 't5' })
  for (const order of [
    [resumed, oldAtShell, child],
    [oldAtShell, resumed, child],
  ]) {
    const provider = providerOver(new Map())
    provider.syncTerminals(order, now)
    const summaries = provider.list(now).summaries
    expect(summaries.find(s => s.sessionKey === 'herdr:local:s5')?.state).not.toBe('ended')
    expect(summaries.find(s => s.sessionKey === 'herdr:local:s2')?.explicitParentKey).toBe('herdr:local:s5')
  }
})

test('a session no read has reached names the agent its terminal reports, also after it leaves the list and comes back', () => {
  const provider = providerOver(new Map())
  const codex = {
    ...agent('t2', { [SESSION_LABEL]: 's2' }),
    program: { name: 'codex', shell: false },
    report: { app: 'codex' },
  }
  const agents = () => provider.list(now).summaries.map(s => [s.sessionId, s.agent])

  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' }), codex], now)
  expect(agents()).toEqual([
    ['s1', 'Claude'],
    ['s2', 'Codex'],
  ])
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' })], now)
  provider.syncTerminals([agent('t1', { [SESSION_LABEL]: 's1' }), codex], now)
  expect(agents()).toEqual([
    ['s1', 'Claude'],
    ['s2', 'Codex'],
  ])
})
