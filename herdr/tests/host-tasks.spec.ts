import { expect, setSystemTime, test } from 'bun:test'

import { buildSessionTree } from '../../core/domain/session-tree'
import type { Run } from '../../core/domain/gh'
import { WATCH_SLICE_MS, startBackground } from '../src/background'
import { CodexDaemonAnswers } from '../src/codex-daemon'
import type { PlaceRead } from '../src/place'
import { READ_LEASE_MS } from '../src/reads'
import { REREAD_MS } from '../src/status-look'
import { NearView } from '../src/near-view'
import { UnseenSpace } from '../src/unseen-space'
import { ScopeController } from '../src/scope-controller'
import { HerdrProvider } from '../src/herdr-provider'
import { readSession, type ReadSession } from '../../core/remote/herdr-read'
import { placesOn } from '../src/place'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { emptySession } from '../../core/view/session-files'
import { demoSession } from '../../core/view/demo'
import type { Session } from '../../types'
import type { HereIo } from '../src/run-here'
import { writtenFiles } from './gpui-stand-in'
import { copyPlace, hostTasks, openPanel } from './gpui-stand-in'
import { HostTasks, NO_WAIT } from './host-tasks'
import { groupScope, listOn } from './list-on'
import { ownContext } from './own-context'
import { demoEnvelopeText } from './fixtures'
import { fakeIo } from './queue-fixtures'

test('a burst of draws while a session read is out leaves no more host tasks than one draw', async () => {
  const { paint, settle } = await openPanel()
  copyPlace.isReadHeld = true
  copyPlace.agentTitle = 'Working 0'
  paint()
  const afterOneDraw = hostTasks().outstanding
  await settle()
  const onceSettled = hostTasks().outstanding
  for (let n = 1; n <= 20; n++) {
    copyPlace.agentTitle = `Working ${n}`
    paint()
  }
  expect(hostTasks().outstanding).toBe(afterOneDraw)
  await settle()
  expect(hostTasks().outstanding).toBe(onceSettled)
}, 30_000)

type TaskContext = {
  spawn(body: (cx: TaskContext) => unknown): unknown
  sleep(ms?: number): Promise<void>
  timer: {
    after(ms: number, fn: (cx: TaskContext) => void): { cancel(): void }
    every(ms: number, fn: (cx: TaskContext) => void): unknown
  }
  notify(): void
  write_to_clipboard(text: string): void
}

function contextOn(tasks: HostTasks) {
  const failures: unknown[] = []
  const ticks: { ms: number; fn: (cx: TaskContext) => void }[] = []
  const cx: TaskContext = {
    spawn: body =>
      tasks.spawn(cx, async (c: TaskContext) => {
        try {
          await body(c)
        } catch (e) {
          failures.push(e)
        }
      }),
    sleep: ms => tasks.sleep(ms),
    timer: {
      after: (ms, fn) => tasks.after(cx, ms, fn),
      every: (ms, fn) => {
        ticks.push({ ms, fn })
        return tasks.every(cx, ms, () => undefined)
      },
    },
    notify() {},
    write_to_clipboard() {},
  }
  const tick = (ms: number) => {
    for (const t of ticks) if (t.ms === ms) t.fn(cx)
  }

  return { cx: ownContext(cx as never), failures, tick }
}

function fillPool(tasks: HostTasks, leave = 0): () => void {
  const taken = 1024 - leave - tasks.outstanding
  tasks.outstanding += taken
  return () => {
    tasks.outstanding -= taken
  }
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

const S1 = 'herdr:local:s1'

function providerReading(read: (sessionId: string) => Promise<PlaceRead>): HerdrProvider {
  const provider = new HerdrProvider(machine => ({ machine, appHome: () => '/home', io: fakeIo().io, read }))
  const program = { name: 'Claude Code', shell: false }
  provider.syncTerminals([{ address: 't1', labels: { [SESSION_LABEL]: 's1', [HOME_LABEL]: '/home' }, program }], 0)
  return provider
}

test('a session read Herdr refuses to start throws nothing and leaves the next read free to start', async () => {
  const tasks = new HostTasks()
  const { cx } = contextOn(tasks)
  const reads: string[] = []
  const provider = providerReading(async sessionId => {
    reads.push(sessionId)
    return { is: 'unchanged' }
  })
  const free = fillPool(tasks)
  provider.read(S1, false, cx, () => ({}))
  free()
  provider.read(S1, false, cx, () => ({}))
  await settle()
  expect(reads).toEqual(['s1'])
})

test('a session read Herdr stops holds the session only for the read lease, and its file is dropped if it ends after', async () => {
  const newest = readSession(demoEnvelopeText())
  let endStopped: (got: ReadSession) => void = () => undefined
  let reads = 0
  const provider = providerReading(() =>
    (reads += 1) === 1 ? new Promise(done => (endStopped = done)) : Promise.resolve(newest),
  )
  const held = () => provider.entryOf(S1)?.held.read
  const { cx } = contextOn(new HostTasks())
  try {
    setSystemTime(0)
    provider.read(S1, false, cx, () => ({}))
    setSystemTime(READ_LEASE_MS - 1)
    provider.read(S1, false, cx, () => ({}))
    await settle()
    expect(reads).toBe(1)
    setSystemTime(READ_LEASE_MS)
    provider.read(S1, false, cx, () => ({}))
    await settle()
    expect(held()).toBe(newest)
    endStopped(readSession(demoEnvelopeText()))
    await settle()
    expect(held()).toBe(newest)
  } finally {
    setSystemTime()
  }
})

test('a refresh asked for while one Herdr stopped still holds the All scope waits only until that one’s lease ends', async () => {
  const session = emptySession()
  const ask = { id: 'q1', kind: 'question' as const, label: '1', ask: 'Ship it?', context: 'Release', options: [] }
  const items = [{ ...ask, rec: null, helps: [], turn: 1, at: 0, from: 'record' as const }]
  const text = JSON.stringify(
    herdrEnvelope(
      { host: 'claude-code', agent: 'Claude', sessionId: 's1', terminal: 't1', writtenAt: 0, remoteActions: [] },
      { ...session, ledger: { ...session.ledger, items } },
    ),
  )
  let fileReads = 0
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: (_path: string) =>
      (fileReads += 1) === 1 ? new Promise<string | null>(() => undefined) : Promise.resolve(text),
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => Date.now(),
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  const program = { name: 'Claude Code', shell: false }
  provider.syncTerminals([{ address: 't1', labels: { [SESSION_LABEL]: 's1', [HOME_LABEL]: '/app' }, program }], 0)
  const bounds: { ms: number; fire: () => void }[] = []
  const clock = {
    ...NO_WAIT,
    timer: { after: (ms: number, fire: () => void) => (bounds.push({ ms, fire }), { cancel: () => undefined }) },
  }
  try {
    setSystemTime(0)
    void provider.refresh(NO_WAIT, false, 0)
    await settle()
    setSystemTime(1_000)
    const next = provider.refresh(clock, false, 1_000)
    await settle()
    expect(bounds.map(b => b.ms)).toEqual([READ_LEASE_MS - 1_000])
    expect(fileReads).toBe(1)
    setSystemTime(READ_LEASE_MS)
    bounds.forEach(b => b.fire())
    await next
    expect(provider.list(READ_LEASE_MS).summaries.map(s => s.asks.length)).toEqual([1])
  } finally {
    setSystemTime()
  }
})

test('a list edge read Herdr refuses to start or to wait for leaves the next one free to start', async () => {
  const { ListScroll } = await import('../src/paint-list')
  for (const leave of [0, 1]) {
    const tasks = new HostTasks()
    const { cx } = contextOn(tasks)
    const scroll = new ListScroll(
      () => ({ near: new NearView(), unseen: new UnseenSpace() }),
      () => {},
    )
    const free = fillPool(tasks, leave)
    scroll.watch(cx, 'all')
    free()
    await settle()
    scroll.watch(cx, 'all')
    await settle()
    expect(scroll.edgesAt('all')).toEqual({ isAbove: false, isBelow: false })
  }
})

test('a Codex daemon ask Herdr refuses to start or to run leaves the next draw free to ask again', async () => {
  const tasks = new HostTasks()
  const { cx } = contextOn(tasks)
  let asks = 0
  const run = ((_args: string[]) => {
    asks += 1
    if (asks === 1) throw new Error('exec exceeded the per-runtime outstanding host task limit of 1024')
    return Promise.resolve({ code: 0, stdout: '', stderr: '' })
  }) as Run
  const answers = new CodexDaemonAnswers(run)
  const cli = { pid: 200, argv: ['codex'] }
  const free = fillPool(tasks)
  expect(answers.isOn(cli, Date.now(), cx)).toBeNull()
  free()
  answers.isOn(cli, Date.now(), cx)
  await settle()
  expect(asks).toBe(1)
  answers.isOn(cli, Date.now(), cx)
  await settle()
  expect(asks).toBe(2)
  expect(answers.isOn(cli, Date.now(), cx)).toBe(false)
})

test('the session folder watch goes on after Herdr refuses its watch, and starts again after Herdr refuses its wait', async () => {
  const tasks = new HostTasks()
  const { cx, tick } = contextOn(tasks)
  const watches: ((e: Error) => void)[] = []
  const watchFolder = (_path: string): Promise<readonly string[]> => {
    if (watches.length === 0) {
      watches.push(() => {})
      throw new Error('watchFolder exceeded the per-runtime outstanding host task limit of 1024')
    }
    return new Promise((_resolve, reject) => watches.push(reject))
  }
  const look = {
    page: { entry: null, load() {}, viewCache: { prepare() {}, turnAges() {} } },
    drawn: { runTimes: [] },
    scopes: { provider: { entryOf: () => undefined } },
    isOnScreen: () => true,
    shownNext: { sessions: { tree: buildSessionTree([]) }, page: { key: null } },
    read() {},
    checkTab: () => {},
    checkLook: async () => {},
    scroll: null,
  }
  startBackground(look, { isChecking: () => false, appHome: () => '/home', watchFolder }, cx)
  await settle()
  expect(watches.length).toBe(2)
  const free = fillPool(tasks)
  watches[1]?.(new Error('no folder'))
  await settle()
  free()
  tick(REREAD_MS)
  await settle()
  expect(watches.length).toBe(3)
})

test('a look check or folder watch Herdr stopped blocks its next start only for the read lease', async () => {
  const tasks = new HostTasks()
  const { cx, tick } = contextOn(tasks)
  let watches = 0
  let stopped = 0
  let checks = 0
  const look = {
    page: { entry: null, load() {}, viewCache: { prepare() {}, turnAges() {} } },
    drawn: { runTimes: [] },
    scopes: { provider: { entryOf: () => undefined } },
    isOnScreen: () => true,
    shownNext: { sessions: { tree: buildSessionTree([]) }, page: { key: null } },
    read() {},
    checkTab: () => {},
    checkLook: () => {
      checks += 1
      return new Promise<void>(() => {})
    },
    scroll: null,
  }
  const watchFolder = () => {
    watches += 1
    return Object.assign(new Promise<readonly string[]>(() => {}), { cancel: () => stopped++ })
  }
  try {
    setSystemTime(0)
    startBackground(look, { isChecking: () => false, appHome: () => '/home', watchFolder }, cx)
    tick(1_000)
    await settle()
    setSystemTime(READ_LEASE_MS - 1)
    tick(1_000)
    tick(REREAD_MS)
    await settle()
    expect([checks, watches]).toEqual([1, 1])
    setSystemTime(READ_LEASE_MS)
    tick(1_000)
    tick(REREAD_MS)
    await settle()
    expect([checks, watches, stopped]).toEqual([2, 2, 1])
    const live = new HostTasks(false)
    const liveCx = contextOn(live)
    let cancels = 0
    let liveWatches = 0
    const watchOnce = () => {
      liveWatches += 1
      return Object.assign(new Promise<readonly string[]>(() => {}), { cancel: () => (cancels += 1) })
    }
    setSystemTime(0)
    startBackground(look, { isChecking: () => false, appHome: () => '/home', watchFolder: watchOnce }, liveCx.cx)
    for (let i = 0; i < 6; i += 1) {
      await live.advance(WATCH_SLICE_MS)
      setSystemTime(live.now)
      liveCx.tick(REREAD_MS)
    }
    await settle()
    expect([liveWatches, cancels]).toEqual([1, 0])
  } finally {
    setSystemTime()
  }
})

async function scopedAskOn(tasks: HostTasks, o: { writeFails?: () => string | null; worker?: Session } = {}) {
  const now = 1_700_000_000_000
  const session = emptySession()
  const ask = { id: 'q1', kind: 'question' as const, label: '1', ask: 'Ship it?', context: 'Release', options: [] }
  const items = [{ ...ask, rec: null, helps: [], turn: 1, at: now - 500, from: 'record' as const }]
  const envelope = (sessionId: string, terminal: string, data: typeof session) =>
    JSON.stringify(
      herdrEnvelope(
        {
          host: 'claude-code',
          agent: 'Claude',
          sessionId,
          terminal,
          writtenAt: now,
          remoteActions: [...REMOTE_ACTIONS],
        },
        data,
      ),
    )
  const files = new Map([
    ['/app/inbox/sessions/s-meta.json', envelope('s-meta', 't-meta', session)],
    [
      '/app/inbox/sessions/s-wrk.json',
      envelope('s-wrk', 't-wrk', o.worker ?? { ...session, ledger: { ...session.ledger, items } }),
    ],
  ])
  const presses: string[] = []
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const io = {
    now: () => now,
    random: () => 0.25,
    write: async (_path: string, text: string) => o.writeFails?.() ?? (presses.push(text), null),
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const { cx } = contextOn(tasks)
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init(true, () => true, cx)
  const labels = (session: string, more: Record<string, string>) => ({
    [SESSION_LABEL]: session,
    [HOME_LABEL]: '/app',
    ...more,
  })
  const program = { name: 'Claude Code', shell: false }
  const running = { state: 'live', report: { app: 'claude-code' } }
  controller.syncTerminals(
    [
      { address: 't-meta', labels: labels('s-meta', { 'fleet.role': 'coordinator' }), program, ...running },
      { address: 't-wrk', labels: labels('s-wrk', { 'fleet.parent': 't-meta' }), program },
    ],
    true,
    cx,
    now,
  )
  await controller.provider.refresh(NO_WAIT, false, now)
  const rowId = 'scoped:herdr:local:s-wrk/q1'
  const { list, draw } = listOn(controller, groupScope('herdr:local:s-meta'))
  list.selectRow(rowId, cx)
  const row = () => {
    const block = draw(now).blocks.find(b => b.id === rowId)
    if (block?.kind !== 'row') throw new Error(`no row ${rowId}`)
    return block
  }
  const sent = () =>
    presses.flatMap(text => {
      const parsed = pressFile(text)
      return parsed.ok && 'press' in parsed.file ? [parsed.file.press] : []
    })

  return { list, draw, cx, rowId, row, sent }
}

test('a reply Herdr refuses to send keeps its text in the open field and shows why on its row', async () => {
  const tasks = new HostTasks()
  const { list, cx, rowId, row, sent } = await scopedAskOn(tasks)
  list.openField(rowId, 'Reply', cx)
  list.editDraft(rowId, 'Ship on Friday', cx)
  row()
  const free = fillPool(tasks)
  list.sendDraft(rowId, cx)
  free()
  expect(list.drafts.get(rowId)).toBe('Ship on Friday')
  expect(list.typing).toBe(rowId)
  expect(row().feedback?.text).toStartWith('Not applied: ')
  expect(row().feedback?.text).toContain('host task limit')
  list.sendDraft(rowId, cx)
  await settle()
  expect(sent()).toEqual([{ action: 'type', id: 'q1', text: 'Ship on Friday' }])
  expect(list.drafts.get(rowId)).toBe('Ship on Friday')
  expect(list.typing).toBeNull()
})

test('a row press Herdr refuses to send shows why on its row, and the next press sends', async () => {
  const tasks = new HostTasks()
  const { list, cx, rowId, row, sent } = await scopedAskOn(tasks)
  const dismiss = row().buttons.find(b => b.label === 'Dismiss')
  if (dismiss === undefined) throw new Error('no Dismiss button')
  const free = fillPool(tasks)
  list.handleButton(dismiss, list.drawn, cx)
  free()
  expect(row().feedback?.text).toStartWith('Not applied: ')
  list.handleButton(dismiss, list.drawn, cx)
  await settle()
  expect(sent()).toEqual([{ action: 'dismiss', id: 'q1' }])
  expect(row).toThrow(`no row ${rowId}`)
})

test('a reply whose press Herdr could not write opens its field again with its words, unless the person moved since', async () => {
  const tasks = new HostTasks()
  let why: string | null = 'the disk is full'
  const { list, cx, rowId, row } = await scopedAskOn(tasks, { writeFails: () => why })
  list.openField(rowId, 'Reply', cx)
  list.editDraft(rowId, 'Ship on Friday', cx)
  row()
  list.sendDraft(rowId, cx)
  expect(list.typing).toBeNull()
  await settle()
  expect([list.typing, list.typingHint, list.drafts.get(rowId)]).toEqual([rowId, 'Reply', 'Ship on Friday'])
  expect(row().feedback?.text).toContain('the disk is full')
  list.sendDraft(rowId, cx)
  list.leave()
  await settle()
  expect([list.typing, list.drafts.get(rowId)]).toEqual([null, 'Ship on Friday'])
  why = null
})

test('an open shows "Opening" while it runs, then that it opened, why Herdr refused to run it, or why the press was not applied', async () => {
  const tasks = new HostTasks()
  const opened: string[][] = []
  const io: HereIo = {
    machine: null,
    run: args => tasks.call(async () => (opened.push(args), { code: 0, stdout: '', stderr: '' })),
    runThere: async () => ({ code: 1, stdout: '', stderr: '' }),
    home: '/home',
    projectFolder: null,
    copiedHere: () => null,
    copy() {},
  }
  const { list, draw, cx } = await scopedAskOn(tasks, { worker: demoSession(1_700_000_000_000, 'Claude') })
  list.expandedFolds.add('all-prs')
  const pr = () => {
    const block = draw(Date.now(), 'prs').blocks.find(b => b.kind === 'pr')
    if (block?.kind !== 'pr') throw new Error('no PR block')
    return block
  }
  const open = pr().buttons.find(b => b.does.is === 'press' && b.does.kind === 'local')
  if (open === undefined) throw new Error('no open button')
  const press = () => list.handleButton(open, list.drawn, cx, { hereIo: () => io })
  press()
  expect(pr().feedback?.text).toStartWith('Opening ')
  await settle()
  expect([pr().feedback?.text.startsWith('✓ Opened '), pr().feedback?.tone, opened.length]).toEqual([true, 'muted', 1])
  const freeAllButOne = fillPool(tasks, 1)
  press()
  freeAllButOne()
  await settle()
  expect([pr().feedback?.tone, pr().feedback?.text.includes('host task limit')]).toEqual(['error', true])
  const free = fillPool(tasks)
  press()
  free()
  expect(pr().feedback?.text).toStartWith('Not applied: ')
  press()
  await settle()
  expect([pr().feedback?.tone, opened.length]).toEqual(['muted', 2])
})

test('a fold Herdr refuses to save throws nothing, and is saved on the next try', async () => {
  const { panel, cx, settle: settlePanel } = await openPanel()
  const read = panel.page.readSession
  if (read === null) throw new Error('the panel read no session')
  const [first, second] = read.session.ledger.items.map(i => i.id)
  if (first === undefined || second === undefined) throw new Error('the demo session has fewer than two items')
  const saved = (row: string) =>
    writtenFiles.filter(f => f.text.includes('"collapse"') && f.text.includes(`"row":"${row}"`)).length
  const before = saved(first)
  const free = fillPool(hostTasks())
  expect(() =>
    panel.page.run({ kind: 'save-collapse', id: first, isCollapsed: true }, panel.steps.contextOf(cx as never)),
  ).not.toThrow()
  free()
  await settlePanel()
  expect(saved(first)).toBe(before)
  panel.page.run({ kind: 'save-collapse', id: second, isCollapsed: true }, panel.steps.contextOf(cx as never))
  await settlePanel()
  expect(saved(first)).toBe(before + 1)
})
