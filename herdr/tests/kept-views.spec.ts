import { afterEach, expect, setSystemTime, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { readSession } from '../../core/remote/herdr-read'
import { NO_HOLDS } from '../../core/view/timing'
import { readWakeAt } from '../../core/view/ui-controller-clock'
import { freshUi } from '../../core/view/ui-controller-types'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import type { FoldKind, Session } from '../../types'
import { hasAgeTurned } from '../src/ages'
import { startBackground } from '../src/background'
import { HERDR_LOOK } from '../src/controller'
import { tabBlocks, type LookUi } from '../src/draw'
import { HerdrProvider } from '../src/herdr-provider'
import { placesOn } from '../src/place'
import { readView } from '../src/screen'
import { REREAD_MS } from '../src/status-look'
import { placingTimes, viewInputsKey, type ViewInputs } from '../src/view-inputs'
import { NOW, demoEnvelopeText, demoScreen, dismissedSession, uiOn } from './fixtures'
import { NO_WAIT } from './host-tasks'

const FILE = '/app/inbox/sessions/s1.json'
const FOLDS: FoldKind[] = ['question', 'task', 'issue', 'opportunity', 'pr']
const UNFOLDED: Partial<LookUi> = {
  selected: 'd11',
  unfolded: FOLDS,
  closedAll: FOLDS,
}
const TABS: ShownTab[] = ['needsYou', 'findings', 'prs', 'overview']
const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE

function readOf(session: Session) {
  const read = readSession(JSON.stringify({ ...JSON.parse(demoEnvelopeText()), session }))
  if (read.is !== 'read') throw new Error('the sample session did not read')
  return read
}

const demo = (): Session => JSON.parse(demoEnvelopeText()).session

const PR = 'acme/visor#27'
const REOPENED_PR = 'acme/visor#99'

afterEach(() => {
  setSystemTime()
})

const PENDING = { state: 'pending' as const, at: NOW, parts: [] }

function agedSession(): Session {
  const s = demo()
  const { ledger } = s
  const items = ledger.items.map(i =>
    i.earlier ? { ...i, earlier: { ...i.earlier, at: NOW - 23.5 * HOUR + 23 * MINUTE + 35 * SECOND } } : i,
  )
  const closed = ledger.closed.map(c => ({ ...c, at: NOW - 77 * MINUTE - 55 * SECOND }))
  const closedFindings = ledger.closedFindings.map(c => ({ ...c, closedAt: NOW - 90 * MINUTE - 15 * SECOND }))
  const subjects = ledger.overview?.subjects.map(x =>
    x.id === 's5' ? { ...x, changedAt: NOW - 24 * HOUR + 37 * MINUTE + 5 * SECOND } : x,
  )
  const overview = ledger.overview && { ...ledger.overview, subjects: subjects ?? [] }
  const order = { refs: [PR], label: null, why: null, statuses: null, dismissed: [], by: 'Claude' }
  const prOrder = { ...order, at: NOW - 3 * HOUR - 41 * MINUTE - 43 * SECOND }
  const views = Object.fromEntries(
    Object.entries(s.prViews.views).map(([ref, v]) => [ref, { ...v, fetchedAt: NOW - 33 * SECOND }]),
  )
  const reopened = {
    kind: 'local' as const,
    action: 'pr-undo',
    text: 'Reopen',
    at: NOW,
    dismissedAt: NOW - 2 * HOUR - 50 * MINUTE - 25 * SECOND,
    result: { state: 'failed' as const, at: NOW, parts: [] },
  }
  const lastActions = Object.fromEntries(
    Object.entries({ ...s.lastActions, [`pr:${REOPENED_PR}`]: reopened }).map(([id, last]) => [
      id,
      last.action === 'pr-dismiss' ? { ...last, at: NOW - 2 * HOUR - 5 * MINUTE - 25 * SECOND } : last,
    ]),
  )
  return {
    ...s,
    lastActions,
    ledger: { ...ledger, items, closed, closedFindings, overview, prOrder, prs: [...ledger.prs, REOPENED_PR] },
    prViews: { ...s.prViews, views },
  }
}

function pressedSession(): Session {
  const dismissedOne = dismissedSession('d12', NOW - 6 * SECOND)
  const s = dismissedSession('d13', NOW - 30 * MINUTE, dismissedOne)
  const closed = s.ledger.closed.map(c =>
    c.id === 'd13' ? { ...c, how: 'claude' as const, outcome: 'closed by Claude' } : c,
  )
  const dismissed = { kind: 'mark' as const, action: 'pr-dismiss', text: 'Dismissed', at: NOW - 7 * SECOND }
  const opened = { kind: 'local' as const, action: 'open', text: 'Open', at: NOW, result: PENDING }
  const lastActions = { ...s.lastActions, [`pr:${PR}`]: dismissed, d11: opened }
  return { ...s, ledger: { ...s.ledger, closed }, lastActions }
}

const timesIn = (value: unknown): number[] =>
  typeof value === 'number' && value > NOW - 72 * HOUR
    ? [value]
    : typeof value === 'object' && value !== null
      ? Object.values(value).flatMap(timesIn)
      : []

const KINDS = [
  { on: 'this computer', address: 't1' },
  { on: 'another machine', address: 'm2/t1' },
]

function providerOver(files: Map<string, string>, address: string) {
  const io = {
    now: () => NOW,
    random: () => 0.5,
    write: async () => null,
    isGone: async () => false,
    claim: async () => true,
    wake: async () => undefined,
  }
  const calls = {
    appHome: () => '/app',
    home: () => '/home',
    readTextFile: async (path: string) => files.get(path) ?? null,
    writeTextFile: async () => null,
    exec: async (_command: string, args: readonly string[]) => {
      const text = files.get(args.at(-1) ?? '')
      return { code: text === undefined ? 1 : 0, stdout: text === undefined ? '' : `${Bun.hash(text)} 1 p`, stderr: '' }
    },
    hc: async () => ({ code: 0, stdout: '', stderr: '' }),
  }
  const provider = new HerdrProvider(placesOn(calls, io, () => io))
  const labels = { [HOME_LABEL]: '/app', [SESSION_LABEL]: 's1' }
  const terminal = { address, labels, program: { name: 'Claude Code', shell: false }, state: 'live' }
  provider.syncTerminals([{ ...terminal, report: { app: 'claude-code' } }], NOW)
  const drawn = () => {
    const { summaries, degraded, unread } = provider.list(NOW)
    const lastActions = summaries.map(s => provider.entryOf(s.sessionKey)?.view?.lastActions)
    return JSON.stringify([summaries, degraded, unread, lastActions])
  }
  return { provider, drawn }
}

for (const { on, address } of KINDS) {
  test(`a check on ${on} draws for each change to the session and for nothing else`, async () => {
    const files = new Map([[FILE, demoEnvelopeText()]])
    const { provider } = providerOver(files, address)
    const check = () => provider.refresh(NO_WAIT, true, NOW)
    await check()
    const s = demo()
    const [first, ...rest] = s.ledger.items
    if (first === undefined) throw new Error('the sample session has no item')
    const withItems = (items: Session['ledger']['items']) =>
      demoEnvelopeText({ session: { ...s, ledger: { ...s.ledger, items } } })
    const original = demoEnvelopeText()
    const steps: [string, string | null][] = [
      ['a new question', withItems([...s.ledger.items, { ...first, id: 'new1', ask: 'Ship it?' }])],
      ['an answer', withItems(rest)],
      ['an undo', original],
      ['a half-written file', original.slice(0, 40)],
      ['the same file again', original],
      ['no file', null],
      ['the same file once more', original],
    ]

    for (const [what, text] of steps) {
      if (text === null) files.delete(FILE)
      else files.set(FILE, text)
      expect([what, await check()]).toEqual([what, true])
    }
    expect([await check(), await check()]).toEqual([false, false])
  })

  test(`checks of an unchanged file on ${on} show what a first read at that moment shows`, async () => {
    const files = new Map([[FILE, demoEnvelopeText({ session: pressedSession() })]])
    const checked = providerOver(files, address)
    for (const after of [0, 3 * SECOND, 16 * SECOND, MINUTE, 2 * MINUTE, 31 * MINUTE, 3 * HOUR, 25 * HOUR]) {
      const fresh = providerOver(files, address)
      setSystemTime(NOW + after)
      await checked.provider.refresh(NO_WAIT, true, NOW + after)
      await fresh.provider.refresh(NO_WAIT, false, NOW + after)

      expect([after, checked.drawn()]).toEqual([after, fresh.drawn()])
    }
  })
}

test('two states of the look with one key read the same view', () => {
  const read = readOf(pressedSession())
  const times = placingTimes(read.session)
  const edges = [...new Set(timesIn(read.session))].flatMap(t => [t, t + 1])
  const base: ViewInputs = { holds: { ...NO_HOLDS, shownSince: NOW - HOUR }, notes: {} }
  const replies = { d13: NOW - 2 * HOUR }
  const states: ViewInputs[] = [
    base,
    ...[null, 0, ...edges].flatMap(shownSince =>
      [null, { since: NOW - 8 * SECOND, last: NOW }, { since: NOW, last: NOW }].map(listInput => ({
        ...base,
        holds: { ...base.holds, shownSince, listInput },
      })),
    ),
    { ...base, holds: { ...base.holds, replies } },
    { ...base, holds: { ...base.holds, replies, drafted: ['d13'] } },
    { ...base, holds: { ...base.holds, replies, discarded: { d13: NOW } } },
    { ...base, holds: { ...base.holds, undoShown: ['d12'] } },
    { ...base, holds: { ...base.holds, listInput: { since: NOW - 8 * SECOND, last: NOW }, undoOut: [`pr:${PR}`] } },
    { ...base, notes: { d11: { text: 'Copied', at: NOW } as never } },
  ]
  const viewOf = ({ holds, notes }: ViewInputs) => JSON.stringify(readView(read, NOW, holds, notes, null))
  const byKey = new Map<string, Set<string>>()
  for (const state of states) {
    const key = viewInputsKey(state, times)
    byKey.set(key, (byKey.get(key) ?? new Set()).add(viewOf(state)))
  }

  expect(byKey.size).toBeLessThan(states.length)
  expect([...byKey.values()].map(views => views.size)).toEqual([...byKey].map(() => 1))
})

test('the look knows each time an age it draws reads differently', () => {
  const read = readOf(agedSession())
  const ui = { ...freshUi(HERDR_LOOK), shownSince: NOW }
  const holds = { ...NO_HOLDS, shownSince: NOW }
  const viewAt = (now: number): SessionView => readView(read, now, holds, {}, null)
  const drawnAt = (view: SessionView, now: number) =>
    JSON.stringify(TABS.map(tab => tabBlocks({ ...demoScreen(), view, now }, uiOn(tab, UNFOLDED))))
  const steps = Array.from({ length: 70 * 6 }, (_, i) => i * 10 * SECOND)
  const missed: number[] = []
  let turned = 0
  let since = NOW
  let view = viewAt(since)
  let drawn = drawnAt(view, since)
  for (const step of steps) {
    const now = NOW + step
    const next = viewAt(now)
    const nextDrawn = drawnAt(next, now)
    const isWoken = (readWakeAt(ui, view, since) ?? Infinity) <= now
    if (nextDrawn !== drawn) {
      turned += 1
      if (!isWoken && !hasAgeTurned(read.session, view, FOLDS, since, now)) missed.push(step)
    }
    ;[since, view, drawn] = [now, next, nextDrawn]
  }

  expect(turned).toBeGreaterThan(50)
  expect(missed).toEqual([])
})

for (const isAwaiting of [false, true]) {
  test(`the reread between draws ${isAwaiting ? 'reads the file whole while a press is out' : 'only checks the file'}`, () => {
    const loads: [string, boolean | undefined][] = []
    const ticks = new Map<number, () => void>()
    const cx = {
      spawn() {},
      sleep: async () => {},
      timer: {
        every: (ms: number, fn: (cx: never) => void) => ticks.set(ms, () => fn(cx as never)),
        after: () => ({ cancel() {} }),
      },
      notify() {},
    }
    const look = {
      sessionId: 's1',
      place: { machine: null },
      load: (id: string, _cx: unknown, isCheck?: boolean) => void loads.push([id, isCheck]),
      isOnScreen: () => true,
      viewCache: { prepare() {}, turnAges() {} },
      queue: { isAwaiting: () => isAwaiting },
      checkLook: async () => {},
      scroll: null,
    }
    startBackground(look, { isChecking: () => false, appHome: () => '/app', watchFolder: async () => [] }, cx)
    ticks.get(REREAD_MS)?.()

    expect(loads).toEqual([['s1', !isAwaiting]])
  })
}
