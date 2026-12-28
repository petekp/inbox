import { afterEach, beforeEach, expect, mock, setSystemTime, spyOn, test } from 'bun:test'

import { closeItem } from '../../core/domain/ledger-close'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { demoSession } from '../../core/view/demo'
import { emptySession } from '../../core/view/session-files'
import { openRowOf } from '../../core/view/ui-controller-selection'
import type { ReadHooks } from '../src/entry-reads'
import { FetchedReads } from '../src/fetched'
import { HerdrProvider } from '../src/herdr-provider'
import { ownStep } from '../src/own-step'
import { placesOn } from '../src/place'
import * as summaries from '../src/provider-summary'
import * as screen from '../src/screen'
import { cutOff, RUNNING_CLOCK } from './cut-off'
import { AGENT } from './fixtures'
import { hostTasks, openPanel, sessionFiles } from './gpui-stand-in'
import { hostCall } from './host-tasks'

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
  const pathOf = (id: string) => `/app/inbox/sessions/${id}.json`
  const files = new Map(ids.map(id => [pathOf(id), fileAsking(id, `Ship ${id}?`)]))
  let isAnswering = true
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async (_: string, args: readonly string[]) => {
      if (!isAnswering) throw new Error('no answer')
      return { code: 0, stdout: `${Bun.hash(files.get(args.at(-1) ?? '') ?? '')} 42 file`, stderr: '' }
    },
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
    publish: (id: string, ask: string) => files.set(pathOf(id), fileAsking(id, ask)),
    remove: (id: string) => files.delete(pathOf(id)),
    answer: (isNow: boolean) => (isAnswering = isNow),
    stored: () => {
      const [summary] = provider.list(clock).summaries
      const entry = summary && provider.entryOf(summary.sessionKey)
      if (!entry) throw new Error('no session listed')
      return entry.stored
    },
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
  const { stored, publish, refresh } = world(['s1'], `b${esc}[1mox/`)
  publish('s1', `Run ${esc}[31mit${csi}2J now${del} ${words}`)
  await refresh()
  const [question] = stored().view?.needsYou.questions ?? []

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

type Panel = Awaited<ReturnType<typeof openPanel>>
async function writtenPress(panel: Panel['panel']) {
  const deadline = performance.now() + 3_000
  while (!panel.page.queue.outs[0]?.isWritten) {
    if (performance.now() >= deadline) throw new Error('No press reached the session file')
    await Bun.sleep(2)
  }
  return panel.page.queue.outs[0]
}

const refreshOf = (panel: Panel['panel'], cx: Panel['cx']) =>
  panel.scopes.provider.refresh(RUNNING_CLOCK, true, Date.now(), panel.readHooks(cx as never))

test('the open page hears how a press went after Herdr cut it off as it heard', async () => {
  const { panel, cx, paint } = await openPanel()
  paint()
  panel.page.apply(
    [{ type: 'press', press: { action: 'dismiss', id: 'd13' }, by: 'key' } as never],
    panel.steps.contextOf(cx as never),
  )
  const out = await writtenPress(panel)
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW + 1 }
  const lastPress = { id: out.pressId, outcome: 'refused', why: 'This changed before your press' }
  sessionFiles.set(
    'here /app/inbox/sessions/s1.json',
    JSON.stringify({ ...herdrEnvelope(source, demoSession(NOW, AGENT)), lastPress }),
  )
  spyOn(panel.page, 'settled').mockImplementationOnce(() => cutOff())
  expect(Object.keys(panel.page.ui.pressesOut)).toHaveLength(1)
  later(REFRESH_MS)
  await refreshOf(panel, cx)
  paint()
  expect(Object.keys(panel.page.ui.pressesOut)).toHaveLength(0)
})

test('a second reply its host queued folds its row, though Herdr cuts off the page each time it hears how the press went', async () => {
  const { panel, cx, paint } = await openPanel()
  const pane = panel.steps.contextOf(cx as never)
  paint()
  const file = 'here /app/inbox/sessions/s1.json'
  const demo = demoSession(NOW, AGENT)
  const publish = (reply: string, at: number, lastPress: object | null) => {
    const last = {
      ...{ kind: 'handoff' as const, action: 'type', text: 'Reply', reply, at },
      ...{ turnsStarted: demo.presence.turnsStarted, delivery: { state: 'queued' as const, message: reply } },
    }
    const session = {
      ...demo,
      presence: { ...demo.presence, turnsApplied: demo.presence.turnsStarted },
      lastActions: { ...demo.lastActions, d13: last },
    }
    const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: at }
    sessionFiles.set(file, JSON.stringify({ ...herdrEnvelope(source, session), lastPress }))
  }
  const isOpen = () => {
    const { view } = panel.page
    if (view === null) throw new Error('the page has no view')
    return openRowOf(panel.page.ui, view, 'needsYou') === 'd13'
  }
  publish('Ship it', NOW + 1, null)
  later(REFRESH_MS)
  await refreshOf(panel, cx)
  paint()
  panel.page.apply([{ type: 'select', tab: 'needsYou', id: 'd13', by: 'key' }], pane)
  panel.page.apply([{ type: 'collapse', id: 'd13', isCollapsed: false }], pane)
  expect(isOpen()).toBe(true)
  const press = { action: 'type' as const, id: 'd13', text: 'Ship it after lunch' }
  panel.page.apply([{ type: 'press', press, by: 'key' }], pane)
  const out = await writtenPress(panel)
  expect(isOpen()).toBe(true)
  publish(press.text, clock, { id: out.pressId, outcome: 'applied' })
  const cuts = spyOn(panel.page.queue, 'takeEnded').mockImplementation(() => cutOff())
  try {
    for (const _ of [1, 2, 3]) {
      later(REFRESH_MS)
      await refreshOf(panel, cx)
      paint()
      expect(isOpen()).toBe(false)
    }
  } finally {
    cuts.mockRestore()
  }
  expect(panel.page.queue.outs).toHaveLength(0)
})

const closedInFile = (id: string) => {
  const demo = demoSession(NOW, AGENT)
  const closed = { ...demo, ledger: closeItem(demo.ledger, id, { how: 'claude', outcome: 'handled' }, NOW) }
  const source = { host: 'claude-code' as const, agent: AGENT, sessionId: 's1', terminal: 't1', writtenAt: NOW + 1 }
  sessionFiles.set('here /app/inbox/sessions/s1.json', JSON.stringify(herdrEnvelope(source, closed)))
}

const PAGE_CUTS = {
  'building its view': { cut: () => CUTS['building its view'](), triedAfter: 2000 },
  'taking the terminal controls out of its view': {
    cut: () => CUTS['taking the terminal controls out of its view'](),
    triedAfter: 2000,
  },
  'hearing of it': {
    cut: (panel: Panel['panel']) => spyOn(panel, 'tookRead').mockImplementation(() => cutOff()),
    triedAfter: 150,
  },
}

for (const [work, { cut, triedAfter }] of Object.entries(PAGE_CUTS))
  test(`the open page moves on from a row its agent closed, though Herdr first cut it off while ${work}`, async () => {
    const { panel, cx, paint } = await openPanel()
    paint()
    panel.page.apply([{ type: 'select', tab: 'needsYou', id: 'd13', by: 'key' }], cx as never)
    paint()
    closedInFile('d13')
    later(REFRESH_MS)
    await refreshOf(panel, cx)
    const selected = () => panel.blocks.flatMap(b => (b.kind === 'row' && b.isSelected ? [b.id] : []))
    const cuts = cut(panel)
    try {
      paint()
      expect(cuts).toHaveBeenCalled()
      expect(selected()).toEqual(['d13'])
    } finally {
      cuts.mockRestore()
    }
    later(triedAfter)
    hostTasks().runWaiting(triedAfter)
    paint()

    expect(selected()).toHaveLength(1)
    expect(selected()).not.toContain('d13')
  })

async function twoReads() {
  const { panel, cx, paint } = await openPanel()
  paint()
  const from = panel.page.readSession
  closedInFile('d13')
  later(REFRESH_MS)
  await refreshOf(panel, cx)
  paint()
  const to = panel.page.readSession
  if (from === null || to === null || from === to) throw new Error('no second read')
  const fetched = new FetchedReads()
  const drew = (read: typeof from) => {
    const work = fetched.drew(read, false, clock)
    let part = work.next()
    while (!part.done) part = work.next()
    return part.value
  }
  drew(from)
  later(16)
  const noteOf = (read: typeof from) => () => fetched.note(panel, read, panel.page.ui, clock)
  return { fetched, drew, to, note: noteOf(to), noteKey: noteOf(from) }
}

test('a file that lands with a move is compared with the last one in calls of its own', async () => {
  const { panel, cx, paint } = await openPanel()
  paint()
  later(16)
  panel.page.apply([{ type: 'select', tab: 'needsYou', id: 'd12', by: 'key' }], cx as never)
  closedInFile('d13')
  await refreshOf(panel, cx)
  const { undrawableReadView } = screen
  const calls: number[] = []
  const builds = spyOn(screen, 'undrawableReadView').mockImplementation((...args) => {
    calls.push(hostCall.count)
    return undrawableReadView(...args)
  })
  try {
    paint()
    expect(calls.length).toBeGreaterThan(1)
    expect(new Set(calls).size).toBe(calls.length)
  } finally {
    builds.mockRestore()
  }
})

test('comparing a read with the one before it goes on after a stop from the part Herdr stopped', async () => {
  const { fetched, drew, to, note } = await twoReads()
  note()
  expect(fetched.preparePart(clock)).toBe(true)
  const { undrawableReadView } = screen
  const builds = spyOn(screen, 'undrawableReadView')
  try {
    expect(fetched.preparePart(clock)).toBe(true)
    builds.mockImplementationOnce(() => cutOff())
    expect(() => fetched.preparePart(clock)).toThrow('interrupted')
    builds.mockImplementation(undrawableReadView)
    while (fetched.preparePart(clock));
    expect(drew(to).has('d13')).toBe(true)
    expect(builds).toHaveBeenCalledTimes(2)
  } finally {
    builds.mockRestore()
  }
})

test('a comparison that ends late still tells what the read changed', async () => {
  const { fetched, drew, to, note } = await twoReads()
  note()
  while (fetched.preparePart(clock)) later(300)
  expect(drew(to).has('d13')).toBe(true)
})

test('a page waits a second at most for a comparison, though a new read lands before each one ends', async () => {
  const { fetched, drew, to, note } = await twoReads()
  const builds = spyOn(screen, 'undrawableReadView')
  try {
    for (let ms = 0; ms <= 1_000; ms += 250) {
      note()
      expect(fetched.preparePart(clock)).toBe(true)
      later(250)
    }
    note()
    const before = builds.mock.calls.length
    expect(fetched.preparePart(clock)).toBe(false)
    expect(drew(to).size).toBe(0)
    expect(builds).toHaveBeenCalledTimes(before)
  } finally {
    builds.mockRestore()
  }
})

test('a page waits a second at most from the key that came before the file', async () => {
  const { fetched, note, noteKey } = await twoReads()
  noteKey()
  later(700)
  note()
  expect(fetched.preparePart(clock)).toBe(true)
  later(400)
  expect(fetched.preparePart(clock)).toBe(false)
})

const READ_CUTS = ['parsing its file', 'building its view', 'taking the terminal controls out of its view'] as const

async function cutsInAMinute(cuts: { mock: { calls: unknown[] } }, refresh: () => Promise<unknown>) {
  const before = cuts.mock.calls.length
  for (let ms = 0; ms < 60_000; ms += REFRESH_MS) {
    await refresh()
    later(REFRESH_MS)
  }
  return cuts.mock.calls.length - before
}

for (const work of READ_CUTS)
  test(`a file Herdr cuts off each time while ${work} is tried ever less often, and a changed one within 10 seconds`, async () => {
    const { refresh, asks, publish } = world(['s1'])
    const cuts = CUTS[work]()
    try {
      expect(await cutsInAMinute(cuts, refresh)).toBe(5)
    } finally {
      cuts.mockRestore()
    }
    publish('s1', 'Ship it now?')
    await refresh()
    expect(asks()).toEqual(['Ship it now?'])
    publish('s1', 'Ship s1? Last call')
    const nextCuts = CUTS[work]()
    await refresh().finally(() => nextCuts.mockRestore())
    expect(asks()).toEqual(['Ship it now?'])
    later(REFRESH_MS)
    await refresh()
    expect(asks()).toEqual(['Ship s1? Last call'])
  })

test('a page Herdr cuts off each time it hears of a read is told ever less often', async () => {
  const { refresh } = world(['s1'])
  const cuts = mock(() => cutOff())

  expect(await cutsInAMinute(cuts, () => refresh({ held: cuts }))).toBe(5)
})

test('a file that changes before each try is still tried less often', async () => {
  const { refresh, publish } = world(['s1'])
  let changes = 0
  const cuts = CUTS['building its view']()
  try {
    const changed = () => (publish('s1', `Ship build ${++changes}?`), refresh())
    expect(await cutsInAMinute(cuts, changed)).toBe(7)
  } finally {
    cuts.mockRestore()
  }
})

for (const answer of ['is removed', 'is on a machine that stops answering'] as const)
  test(`a session shows that its file ${answer} though Herdr cuts off each view build`, async () => {
    const { refresh, stored, remove, answer: machineAnswers } = world(['s1'], answer === 'is removed' ? '' : 'box/')
    await refresh()
    stored().viewEndsAt = NOW + 1
    later(REFRESH_MS)
    if (answer === 'is removed') remove('s1')
    else machineAnswers(false)
    const cuts = CUTS['building its view']()
    try {
      await refresh()
    } finally {
      cuts.mockRestore()
    }
    const { read, unreachable } = stored().held
    expect([read?.is, unreachable !== null]).toEqual(answer === 'is removed' ? ['missing', false] : ['read', true])
  })

test('a session on a machine that stays silent and then answers builds its view only once', async () => {
  const { refresh, answer } = world(['s1'], 'box/')
  const builds = spyOn(screen, 'undrawableReadView')
  try {
    for (const isAnswering of [true, false, false, true]) {
      answer(isAnswering)
      await refresh()
      later(REFRESH_MS)
    }
    expect(builds).toHaveBeenCalledTimes(1)
  } finally {
    builds.mockRestore()
  }
})

test('building a view and taking the terminal controls out of it run in calls of their own', async () => {
  const { undrawableReadView, drawableReadView } = screen
  let isSameCall = false
  const shared: boolean[] = []
  const build = spyOn(screen, 'undrawableReadView').mockImplementation((...args) => {
    isSameCall = true
    setTimeout(() => (isSameCall = false), 0)
    return undrawableReadView(...args)
  })
  const clean = spyOn(screen, 'drawableReadView').mockImplementation((...args) => {
    shared.push(isSameCall)
    return drawableReadView(...args)
  })
  try {
    await world(['s1']).refresh()
    expect(shared).toEqual([false])
  } finally {
    build.mockRestore()
    clean.mockRestore()
  }
})

test('a new file and an aged view that Herdr both cuts off are each tried less often', async () => {
  const { refresh, stored, publish } = world(['s1'])
  await refresh()
  stored().viewEndsAt = NOW + 1
  later(REFRESH_MS)
  publish('s1', 'Ship it now?')
  const cuts = CUTS['building its view']()
  try {
    expect(await cutsInAMinute(cuts, refresh)).toBe(10)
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
