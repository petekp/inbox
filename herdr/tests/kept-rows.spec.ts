import { expect, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { herdrEnvelope } from '../../core/remote/herdr-envelope'
import { askedOf } from '../../core/domain/responses'
import { demoSession } from '../../core/view/demo'
import type { ShownTab } from '../../core/view/tabs'
import { emptySession } from '../../core/view/session-files'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Item, Session } from '../../types'
import type { Button } from '../src/blocks'
import type { HerdrTerminalRecord } from '../src/herdr-provider'
import type { PaneContext } from '../src/paint-context'
import { placesOn } from '../src/place'
import { RESUME_ALL_ID } from '../src/resume-all'
import { RowClock } from '../src/row-clock'
import { ROW_INPUTS, type RowInputs, type RowSession } from '../src/row-inputs'
import { rowsFor, type RowsDraw } from '../src/scope-draw'
import { sessionsAt } from '../src/scope'
import { ScopeController } from '../src/scope-controller'
import { AGENT, NOW } from './fixtures'
import { NO_WAIT } from './host-tasks'
import { groupScope } from './list-on'
import { ownContext } from './own-context'
import { opts } from './queue-fixtures'

const LEAD = 'herdr:local:lead'
const WORKER = 'herdr:local:worker'
const HALTED = 'herdr:local:halted'
const ROW = `scoped:${WORKER}/d12`

function frozen<T>(value: T, seen = new Set<unknown>()): T {
  if (typeof value !== 'object' || value === null || seen.has(value)) return value
  seen.add(value)
  for (const part of value instanceof Map ? value.values() : Object.values(value)) frozen(part, seen)
  return Object.freeze(value)
}

const shownBy = ({ read: _, ...shown }: RowsDraw) => shown

const stopped = (): Session => ({
  ...emptySession(),
  stop: {
    kind: 'api-error',
    apiError: { cause: 'overloaded', text: null },
    detail: 'overloaded_error',
    resets: null,
    at: NOW - 3000,
  },
})

async function world(isGroup: boolean) {
  const files = new Map<string, string>()
  const publish = (id: string, session: Session, changes = {}) =>
    files.set(
      `/app/inbox/sessions/${id}.json`,
      JSON.stringify({
        ...herdrEnvelope(
          {
            host: 'claude-code',
            agent: AGENT,
            sessionId: id,
            terminal: `t-${id}`,
            writtenAt: NOW,
            remoteActions: [...REMOTE_ACTIONS],
          },
          session,
        ),
        ...changes,
      }),
    )
  publish('lead', demoSession(NOW, AGENT))
  publish('worker', demoSession(NOW, AGENT))
  publish('halted', stopped())
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async () => ({ code: 0, stdout: '', stderr: '' }),
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const disk = { refusal: null as string | null }
  const io = {
    now: () => NOW,
    random: () => 0.25,
    write: async () => disk.refusal,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const tasks: Promise<void>[] = []
  const cx: PaneContext = ownContext({
    notify() {},
    sleep: async () => undefined,
    spawn: body => void tasks.push(body(cx)),
    timer: { every: () => ({ cancel() {} }), after: () => ({ cancel() {} }) },
  })
  const controller = new ScopeController(placesOn(calls, io, () => io))
  controller.init(false, () => true, cx)
  const terminals = new Map<string, HerdrTerminalRecord>(
    ['lead', 'worker', 'halted'].map(id => [
      id,
      {
        address: `t-${id}`,
        labels: {
          [SESSION_LABEL]: id,
          [HOME_LABEL]: '/app',
          'inbox.title': id,
          ...(id !== 'lead' && { 'fleet.parent': 't-lead' }),
          ...(id === 'worker' && { 'fleet.role': 'coordinator' }),
        },
        program: { name: 'Claude Code', shell: false },
        state: 'live',
        report: { app: 'claude-code' },
      },
    ]),
  )
  const sync = () => controller.syncTerminals([...terminals.values()], true, cx, NOW)
  const read = () => controller.provider.refresh(NO_WAIT, false, NOW)
  sync()
  await read()

  const scope = isGroup ? groupScope(LEAD) : ({ kind: 'all' } as const)
  const list = isGroup ? controller.runBy(LEAD) : controller.all
  const at = { now: NOW, followedKey: null as string | null, tab: 'needsYou' as ShownTab }
  const tabRows = () => ({
    tab: at.tab,
    hasOwnRow: false,
    hasRuns: isGroup,
    projectsUse: 'none' as const,
  })
  const sessions = () => sessionsAt(controller.provider, at.followedKey, at.now)
  const draw = () => {
    const rows = list.draw(sessions(), scope, tabRows(), at.now, false)
    frozen(rows.view)
    frozen(rows.blocks)
    list.drew(rows)
    return rows
  }
  const cut = () => list.draw(sessions(), scope, tabRows(), at.now, true)
  const inputs = () => list.inputsFor(sessions(), scope, tabRows())
  const fresh = () => rowsFor(null, inputs(), at.now)
  const buttonOn = (rowId: string, label: string): Button => {
    list.selectRow(rowId, cx)
    const block = draw().blocks.find(b => b.id === rowId)
    const button = block?.kind === 'row' ? block.buttons.find(b => b.label === label) : undefined
    if (!button) throw new Error(`expected ${label} on ${rowId}`)
    return button
  }
  const prRow = (): string => {
    const pr = draw().blocks.find(b => b.kind === 'pr')
    if (!pr) throw new Error('expected a PR')
    return pr.id
  }
  const press = async (button: Button, hostActions = {}) => {
    list.handleButton(button, list.drawn, cx, hostActions)
    await Promise.all(tasks)
  }
  const terminal = (id: string, changes: (t: HerdrTerminalRecord) => HerdrTerminalRecord) => {
    const was = terminals.get(id)
    if (was) terminals.set(id, changes(was))
    sync()
  }

  return {
    at,
    buttonOn,
    controller,
    cut,
    cx,
    disk,
    draw,
    fresh,
    inputs,
    list,
    prRow,
    press,
    publish,
    read,
    sync,
    terminal,
    terminals,
  }
}

type World = Awaited<ReturnType<typeof world>>

const CHANGES: [string, (w: World) => unknown][] = [
  ['every fold opens', w => w.list.toggleAllFolds(w.cx, true)],
  ['every fold closes', w => w.list.toggleAllFolds(w.cx, false)],
  ['every fold opens again', w => w.list.toggleAllFolds(w.cx, true)],
  ['a row is selected', w => w.list.selectRow(ROW, w.cx)],
  ['the selected row collapses', w => w.list.toggleCollapse(ROW, w.cx)],
  ['a reply field opens', async w => w.press(w.buttonOn(ROW, 'Reply'))],
  ['words are typed', w => w.list.editDraft(ROW, 'Ship it', w.cx)],
  ['the reply field closes', w => w.list.closeField(false, w.cx)],
  ['the page shows PRs', w => (w.at.tab = 'prs')],
  [
    'an open the look ran has ended',
    w => {
      const part = { kind: 'open' as const, name: 'the page', isCommand: false, error: null }
      w.list.localResults.set(w.prRow(), { state: 'done', parts: [part], at: w.at.now })
    },
  ],
  ['the result of the open has shown its time', w => (w.at.now += SETTLED_MS)],
  ['the page shows Asks', w => (w.at.tab = 'needsYou')],
  [
    'a press is refused',
    async w => {
      w.disk.refusal = 'The disk is full.'
      await w.press(w.buttonOn(ROW, 'Explain'))
      w.disk.refusal = null
    },
  ],
  ['a press shows an error', w => w.list.pressErrors.set(ROW, 'This item is no longer open.')],
  ['a press goes out', w => w.press(w.buttonOn(ROW, 'Dismiss'))],
  ['the look follows a terminal', w => (w.at.followedKey = WORKER)],
  ['a minute passes', w => (w.at.now += 60_000)],
  [
    'a session is read again',
    async w => {
      w.publish('worker', stopped())
      await w.read()
    },
  ],
  [
    'a session stops taking presses',
    async w => {
      w.publish('worker', demoSession(NOW, AGENT), { isNotTakingPresses: true })
      await w.read()
    },
  ],
  [
    'a press from the own page of a session is refused',
    w => {
      const entry = w.controller.provider.entryOf(WORKER)
      if (!entry) throw new Error('expected the worker')
      const press = { action: 'discuss', id: 'd11' } as const
      w.controller.provider.send(entry, press, { holds: NO_HOLDS, when: [] }, opts('Discuss', 'talk', 1))
    },
  ],
  [
    'a terminal gets another name',
    w => w.terminal('worker', t => ({ ...t, labels: { ...t.labels, 'inbox.title': 'Night build' } })),
  ],
  ['a session ends', w => w.terminal('worker', t => ({ ...t, program: { name: 'zsh', shell: true } }))],
  ['a terminal closes', w => (w.terminals.delete('halted'), w.sync())],
]

for (const isGroup of [false, true])
  test(`${isGroup ? 'A coordinator’s page' : 'All'} keeps its rows while nothing changes, and draws what a fresh build would after each change`, async () => {
    const w = await world(isGroup)
    w.draw()
    const changes = CHANGES.filter(([name]) => !name.startsWith(isGroup ? 'every fold' : 'the page shows'))
    for (const [name, change] of changes) {
      const before = w.draw()
      expect([name, w.draw() === before]).toEqual([name, true])
      await change(w)
      const after = w.draw()
      expect([name, shownBy(after)]).toEqual([name, shownBy(w.fresh())])
      expect([name, Bun.deepEquals(shownBy(after), shownBy(before))]).toEqual([name, false])
    }
  })

for (const isGroup of [false, true])
  test(`${isGroup ? 'A coordinator’s page' : 'All'} opens no ask the person responded to until the agent changes it`, async () => {
    const [untouched, responded] = demoSession(NOW, AGENT).ledger.items.filter(i => i.kind === 'question')
    if (!untouched || !responded) throw new Error('expected two questions')
    const last = { kind: 'talk', action: 'discuss', text: 'Discuss', at: NOW, asked: askedOf(responded) } as const
    const openedWith = async (...items: Item[]) => {
      const w = await world(isGroup)
      const base = emptySession()
      for (const id of ['lead', 'halted']) w.publish(id, base)
      w.publish('worker', { ...base, ledger: { ...base.ledger, items }, lastActions: { [responded.id]: last } })
      await w.read()
      expect(w.draw().drawn.rowIds.toSorted()).toEqual(items.map(i => `scoped:${WORKER}/${i.id}`).toSorted())
      return w.list.selectedKey
    }

    expect(await openedWith(untouched, responded)).toBe(`scoped:${WORKER}/${untouched.id}`)
    expect(await openedWith(responded)).toBe(null)
    expect(await openedWith({ ...responded, ask: 'Which one ships now?' })).toBe(`scoped:${WORKER}/${responded.id}`)
  })

for (const isGroup of [false, true])
  test(`${isGroup ? 'A coordinator’s page' : 'All'} opens an ask again when its answer was not sent, and by itself once the agent changes it`, async () => {
    const question = demoSession(NOW, AGENT).ledger.items.find(i => i.kind === 'question')
    if (!question) throw new Error('expected a question')
    const w = await world(isGroup)
    const base = emptySession()
    const publishItems = async (items: Item[], changes: Partial<Session> = {}) => {
      w.publish('worker', { ...base, ledger: { ...base.ledger, items }, ...changes })
      await w.read()
      w.draw()
    }
    for (const id of ['lead', 'halted']) w.publish(id, base)
    await publishItems([question])
    const rowId = `scoped:${WORKER}/${question.id}`
    expect(w.list.selectedKey).toBe(rowId)
    await w.press(w.buttonOn(rowId, 'Dismiss'))
    w.draw()
    expect(w.list.selectedKey).toBe(null)
    const delivery = { state: 'failed', reason: 'No session' } as const
    const last = {
      kind: 'mark',
      action: 'dismiss',
      text: 'Dismiss',
      at: NOW,
      asked: askedOf(question),
      delivery,
    } as const
    const [out] = w.controller.provider.entryOf(WORKER)?.queue.outs ?? []
    if (!out) throw new Error('expected the press to be out')
    await publishItems([question], {
      lastActions: { [question.id]: last },
      lastHerdrPress: { id: out.pressId, outcome: 'applied' },
    })
    expect(w.list.selectedKey).toBe(rowId)

    w.disk.refusal = 'The disk is full.'
    await w.press(w.buttonOn(rowId, 'Explain'))
    w.list.yieldCursor()
    await publishItems([question])
    expect(w.list.selectedKey).toBe(null)
    await publishItems([{ ...question, ask: 'Which one ships now?' }])
    expect(w.list.selectedKey).toBe(rowId)
  })

test('a session record changed in place redraws its rows', async () => {
  const w = await world(false)
  w.draw()
  const entry = w.controller.provider.entryOf(HALTED)
  if (!entry) throw new Error('expected the stopped session')
  const stop = w.draw().drawn.rowIds.find(id => id.includes(HALTED))
  if (!stop) throw new Error('expected the row of the stopped session')
  w.list.selectRow(stop, w.cx)
  const before = w.draw()
  w.terminal('halted', t => ({ ...t, address: 't-moved' }))
  expect(w.controller.provider.entryOf(HALTED)).toBe(entry)
  const moved = w.draw()
  expect(moved).not.toBe(before)
  expect(shownBy(moved)).toEqual(shownBy(w.fresh()))
  expect(JSON.stringify([...moved.drawn.actions.values()])).toContain('t-moved')
})

type Compared = Omit<RowInputs, 'tree' | 'lastRowIds' | 'sessions'>
type Changes<T> = { [K in keyof T]-?: (value: T[K]) => T[K] }

const INPUT_CHANGES: Changes<Compared> = {
  scope: () => groupScope(LEAD),
  tab: () => 'prs',
  hasOwnRow: hasOwnRow => !hasOwnRow,
  hasRuns: hasRuns => !hasRuns,
  projectsUse: () => 'all',
  listed: listed => ({ ...listed, summaries: listed.summaries.slice(1) }),
  same: same => [...same],
  rowless: keys => [...keys, WORKER],
  settled: () => new Map([[WORKER, []]]),
  broughtBack: rows => new Set([...rows, ROW]),
  followedKey: () => WORKER,
  selectedKey: () => ROW,
  typing: () => ROW,
  collapsedRows: rows => new Set([...rows, ROW]),
  optionsShown: rows => new Set([...rows, ROW]),
  expandedFolds: folds => new Set([...folds, 'closed']),
  shownOrder: order => [...order].reverse(),
  isOpening: isOpening => !isOpening,
  pressErrors: errors => new Map([...errors, [ROW, 'This item is no longer open.']]),
  localResults: results => new Map([...results, [ROW, { state: 'done', parts: [], at: NOW }]]),
  drafts: drafts => new Map([...drafts, [ROW, 'Ship it']]),
  resumeAll: resumeAll => ({ ...resumeAll, isIdle: false }),
  lastProjects: () => ({
    tab: 'needsYou',
    projects: [],
    isHeld: true,
    rows: [{ id: ROW, sessionKey: WORKER }],
    stops: [ROW],
  }),
  putAway: putAway => ({ ...putAway, canSave: !putAway.canSave }),
  still: () => null,
  pressedRows: rows => new Map([...rows, [ROW, { then: 'closes' }]]),
  placing: () => ROW,
  firstReadsUntil: () => NOW + 1,
}

const LISTED_CHANGES: Changes<RowInputs['listed']> = {
  summaries: summaries => summaries.slice(1),
  degraded: degraded => [...degraded, ...degraded, { machine: 'm', reason: 'unreachable' }] as typeof degraded,
  unread: unread => [...unread, ...unread, WORKER] as typeof unread,
  terminals: terminals => terminals.map(t => ({ ...t, isBlocked: true })),
}

const SESSION_CHANGES: Changes<Omit<RowSession, 'queue' | 'held' | 'readable' | 'view' | 'pressed'>> = {
  homeKey: key => key + '-moved',
  terminal: () => 't-moved',
  machine: () => 'm2',
  ended: ended => !ended,
  summary: summary => ({ ...summary }),
  summarized: revision => revision + 1,
  askedAtPress: asked => ({ ...asked }),
}

const QUEUE_CHANGES: Changes<RowSession['queue']> = {
  lines: lines => ({ ...lines }),
  outs: outs => [...outs],
}

const eachChanged = <T extends object>(value: T, changes: Partial<Changes<T>>): [string, T][] =>
  (Object.keys(changes) as (keyof T & string)[]).map(name => {
    const change = changes[name]
    return [name, change ? { ...value, [name]: change(value[name]) } : value]
  })

test('a change to any one input builds the rows again', async () => {
  const w = await world(false)
  w.draw()
  const inputs = ROW_INPUTS.keep(w.inputs())
  const worker = inputs.sessions.get(WORKER)
  if (!worker) throw new Error('expected the worker')
  const withWorker = (session: RowSession) => ({
    ...inputs,
    sessions: new Map([...inputs.sessions, [WORKER, session]]),
  })
  const last = rowsFor(null, inputs, NOW)
  expect(rowsFor(last, withWorker({ ...worker }), NOW)).toBe(last)

  const changed: [string, RowInputs][] = [
    ...eachChanged(inputs, INPUT_CHANGES),
    ...eachChanged(inputs.listed, LISTED_CHANGES).map(([name, listed]): [string, RowInputs] => [
      name,
      { ...inputs, listed },
    ]),
    ...eachChanged(worker, SESSION_CHANGES).map(([name, s]): [string, RowInputs] => [name, withWorker(s)]),
    ...eachChanged(worker.queue, QUEUE_CHANGES).map(([name, queue]): [string, RowInputs] => [
      name,
      withWorker({ ...worker, queue }),
    ]),
  ]
  const kept = changed.filter(([, now]) => rowsFor(last, now, NOW) === last).map(([name]) => name)
  expect(kept).toEqual([])
})

test('rows of a draw Herdr cut off are built again once the clock has turned what they say', async () => {
  const w = await world(false)
  w.draw()
  w.list.toggleAllFolds(w.cx)
  const { cut } = w
  const undrawn = cut()
  expect(cut()).toBe(undrawn)
  w.at.now += 60_000
  const later = cut()
  expect(shownBy(later)).toEqual(shownBy(w.fresh()))
  expect(Bun.deepEquals(shownBy(later), shownBy(undrawn))).toBe(false)
})

test('a try after a cut shows the sessions the last try had, and the next draw the ones read since', async () => {
  const w = await world(false)
  w.draw()
  w.list.toggleAllFolds(w.cx)
  const first = w.cut()
  w.publish('worker', stopped())
  await w.read()
  expect(w.cut()).toBe(first)
  const next = w.draw()
  expect(next).not.toBe(first)
  expect(shownBy(next)).toEqual(shownBy(w.fresh()))
})

test('a try after a cut takes the sessions as they are once a press changed one', async () => {
  const w = await world(false)
  w.draw()
  w.list.toggleAllFolds(w.cx)
  const dismiss = w.buttonOn(ROW, 'Dismiss')
  w.cut()
  w.publish('halted', emptySession())
  await w.read()
  await w.press(dismiss)
  expect(shownBy(w.cut())).toEqual(shownBy(w.fresh()))
})

test('rows that took the time itself are built again', () => {
  const clock = new RowClock(NOW)
  expect(clock.readsSameAt(NOW)).toBe(true)
  clock.now()
  expect(clock.readsSameAt(NOW)).toBe(false)
})

test('Resume all draws each step as a fresh build would, and keeps its rows once its result has gone', async () => {
  const w = await world(false)
  w.publish('worker', stopped())
  await w.read()
  const blocks = w.draw().blocks
  const heading = blocks.find(b => b.kind === 'heading' && b.buttons.some(button => button.id === RESUME_ALL_ID))
  const button = heading?.kind === 'heading' ? heading.buttons.find(b => b.id === RESUME_ALL_ID) : undefined
  if (!button) throw new Error('expected Resume all')
  const drawsAsFresh = () => {
    const fresh = shownBy(w.fresh())
    expect(shownBy(w.draw())).toEqual(fresh)
  }
  w.disk.refusal = 'The disk is full.'
  const pressed = w.press(button)
  drawsAsFresh()
  await pressed
  drawsAsFresh()
  drawsAsFresh()
  w.at.now += SETTLED_MS
  drawsAsFresh()
  const last = w.draw()
  expect(w.draw()).toBe(last)
})

test('a row that has gone and is selected again draws as a fresh build would', async () => {
  const w = await world(false)
  w.list.toggleAllFolds(w.cx)
  const gone = w.draw().drawn.rowIds.findLast(id => id.includes(WORKER))
  if (!gone) throw new Error('expected a row of the worker')
  w.list.selectRow(gone, w.cx)
  w.draw()
  w.terminals.delete('worker')
  w.sync()
  w.list.isOpening = true
  expect(w.draw().drawn.rowIds).not.toContain(gone)
  w.list.selectRow(gone, w.cx)
  const fresh = shownBy(w.fresh())
  expect(shownBy(w.draw())).toEqual(fresh)
})
