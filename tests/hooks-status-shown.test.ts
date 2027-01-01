import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'
import { SESSION_VERSION } from '../core/domain/session-version'
import { isSubjectSeen, LOOK_MIN_MS } from '../core/domain/status-children'
import { DECIDED_KEPT } from '../core/domain/status-limits'
import { DECIDED_ID } from '../core/view/decided-line'
import type { SessionStatus } from '../types'
import { NOW, sessionOf, START, statusOf } from './steps-helpers'
import { w, world } from './hooks-world'
import { PANE } from './hooks-helpers'

const SHOWN_WITHOUT_GOAL = 6

const desktopLook = async ($: Engine, on: On, bodyRows: number) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
  w.statusReply = Array.from({ length: 40 }, (_, n) => `NEW: working | Piece ${n + 1} | under way`).join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({
    ...PANE,
    surface: 'desktop',
    props: { ...PANE.props, scroll: { offset: 0, bodyRows } },
  })
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.post({ tab: 'needsYou' }, { in: 'tabs' })
  await clock.settle()
  const o = seen as unknown as SessionStatus

  return {
    lastLookAt: o.lastLookAt,
    seen: o.subjects.filter(x => isSubjectSeen(o, x)).map(x => x.id),
    ids: o.subjects.map(x => x.id),
  }
}

test('a look at the desktop Status counts as seen only the first subjects, whose rows were surely in the pane’s window', async ($, on) => {
  const look = await desktopLook($, on, 20)

  expect(look.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)
  expect(look.seen).toEqual(look.ids.slice(0, 2))
})

test('a look at a desktop Status that fits the pane’s window counts as seen every subject it drew, and none behind a shut fold', async ($, on) => {
  const look = await desktopLook($, on, 400)

  expect(look.ids).toHaveLength(40)
  expect(look.seen).toEqual(look.ids.slice(0, SHOWN_WITHOUT_GOAL))
})

const terminalSeen = async ($: Engine, on: On, release: string) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.engineVersion = release
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  w.statusReply = Array.from({ length: 40 }, (_, n) => `NEW: working | Piece ${n + 1} | under way`).join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const mountAt = (offset: number) =>
    $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset, bodyRows: 24 } } })
  const top = await mountAt(0)
  await top.press({ key: 'tab-key-overview' })
  await clock.settle()
  await top.press({ key: 'fold-status-more-open' })
  await clock.settle()
  await top.unmount()
  const scrolled = await mountAt(50)
  await clock.advance(LOOK_MIN_MS)
  await scrolled.press({ key: 'tab-key-needsYou' })
  await clock.settle()

  const o = seen as unknown as SessionStatus
  expect(o.lastLookAt).toBe(1_000_000 + LOOK_MIN_MS)

  return o.subjects.flatMap((x, at) => (isSubjectSeen(o, x) ? [at] : []))
}

const from = (first: number, end: number) => Array.from({ length: end - first }, (_, n) => first + n)

test('a look at the terminal Status counts as seen only the subjects whose first line was in the pane’s window, at any of its scrolls', async ($, on) => {
  expect(await terminalSeen($, on, '2.1.336')).toEqual([...from(0, 5), ...from(18, 30)])
})

test('a Status created while the pane already shows the Status page records a look once the page is hidden after five seconds', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'desktop', isInteractive: true })
  const pane = await $.ui.mount({ ...PANE, surface: 'desktop' })
  await pane.post({ tab: 'overview' }, { in: 'tabs' })
  await clock.settle()
  w.statusReply = 'NEW: working | Piece 1 | under way'
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Started.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await pane.post({ tab: 'needsYou' }, { in: 'tabs' })
  await clock.settle()

  expect(seen).toMatchObject({ lastLookAt: clock.now(), look: null })
})

const isFinishedStepSeen = async ($: Engine, on: On, surface: 'terminal' | 'desktop', isFoldOpened: boolean) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface, isInteractive: true })
  w.statusReply = [
    'NEW: working | CSV import | bad rows skipped',
    'GOAL: Import ready to demo | done Parsing works; working Errors explained; queued Demo script',
  ].join('\n')
  await $.prompt.submit({ text: 'build it', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Done.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
  const pane = await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 400 } } })
  const showTab = (tab: string) =>
    surface === 'terminal' ? pane.press({ key: `tab-key-${tab}` }) : pane.post({ tab }, { in: 'tabs' })
  await showTab('overview')
  await clock.settle()
  const foldKey = 'fold-status-steps-done'
  if (isFoldOpened && surface === 'terminal') await pane.press({ key: foldKey })
  if (isFoldOpened && surface === 'desktop') await pane.post({ isUnfolded: true }, { in: foldKey })
  await clock.settle()
  await clock.advance(LOOK_MIN_MS)
  await showTab('needsYou')
  await clock.settle()
  const o = seen as unknown as SessionStatus
  const seenNames = o.milestones.filter(m => isSubjectSeen(o, m)).map(m => m.name)
  expect(seenNames).toEqual(expect.arrayContaining(['Errors explained', 'Demo script']))

  return seenNames.includes('Parsing works')
}

for (const surface of ['terminal', 'desktop'] as const)
  test(`a look at the ${surface} Status counts the open steps as seen, and a finished one only once its fold was open`, async ($, on) => {
    expect(await isFinishedStepSeen($, on, surface, true)).toBe(true)
  })

for (const surface of ['terminal', 'desktop'] as const)
  test(`a look at the ${surface} Status with the fold of finished steps shut leaves them unseen`, async ($, on) => {
    expect(await isFinishedStepSeen($, on, surface, false)).toBe(false)
  })

type Surface = 'terminal' | 'desktop'

const MOST_WRITES = 200
const MOST_UI_READS = 500
const MINUTE_MS = 60_000
const BODY_ROWS = 100
const PAST_THE_LIST = 300

const openLists = async (
  $: Engine,
  on: On,
  panes: readonly { surface: Surface; bodyRows: number }[],
  choiceWord = 'Choice',
) => {
  const clock = mock.clock(on, { now: NOW })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  let seen: unknown = null
  let writes = 0
  let uiReads = 0
  let isEmptied = false
  on('state.get', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    uiReads += 1
    return uiReads > MOST_UI_READS ? new Promise<never>(() => undefined) : next(e)
  })
  on('state.get', { plugin: 'inbox', key: 'session' } as const, async (_$, e, next) => {
    const read = await next(e)
    const saved = read.value?.value as { ledger: { overview: SessionStatus } } | undefined
    if (!isEmptied || !read.value || !saved) return read
    const overview = { ...saved.ledger.overview, decided: [] }

    return { value: { ...read.value, value: { ...saved, ledger: { ...saved.ledger, overview } } } }
  })
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    seen = (e.value as { ledger: { overview: unknown } }).ledger.overview
    return next(e)
  })
  on('state.set', { plugin: 'inbox' } as const, (_$, e, next) => {
    writes += 1
    return writes > MOST_WRITES ? new Promise<never>(() => undefined) : next(e)
  })
  w.surfaces = panes.map(p => p.surface)
  const now = clock.now()
  const decided = Array.from({ length: DECIDED_KEPT }, (_, n) => ({
    at: now - DECIDED_KEPT + n,
    what: `${choiceWord} ${n + 1} stays`,
    why: '',
  }))
  const session = {
    ...sessionOf({ ...statusOf(START), decided }),
    place: { folder: '/tmp/project', branch: null },
  }
  w.stored.set('s:session-1', JSON.stringify({ version: SESSION_VERSION, savedAt: now, ...session }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const mounted = []
  for (const { surface, bodyRows } of panes)
    mounted.push(await $.ui.mount({ ...PANE, surface, props: { ...PANE.props, scroll: { offset: 0, bodyRows } } }))
  const [pane] = mounted
  const [{ surface } = { surface: 'terminal' }] = panes
  if (!pane) throw new Error('no pane was mounted')
  if (surface === 'desktop') await pane.post({ tab: 'overview' }, { in: 'tabs' })
  else await pane.press({ key: 'tab-key-overview' })
  await clock.settle()
  const line = `fold-status-${DECIDED_ID}`
  if (surface === 'desktop') await pane.post({ isUnfolded: true }, { in: line })
  else await pane.press({ key: line })
  await clock.settle()

  const showTab = (tab: 'needsYou' | 'overview' | 'help') => {
    if (surface === 'desktop') return pane.post(tab === 'help' ? { isHelp: true } : { tab }, { in: 'tabs' })
    return pane.press({ key: tab === 'help' ? 'tab-help-above' : `tab-key-${tab}` })
  }

  return {
    panes: mounted,
    writes: () => writes,
    uiReads: () => uiReads,
    shut: async () => {
      if (surface === 'desktop') await pane.post({ isUnfolded: false }, { in: line })
      else await pane.press({ key: line })
      await clock.settle()
    },
    show: async (tab: 'needsYou' | 'overview' | 'help') => {
      await showTab(tab)
      await clock.settle()
    },
    empty: async () => {
      isEmptied = true
      await clock.advance(LOOK_MIN_MS)
      await clock.settle()
    },
    settle: () => clock.settle(),
    scrollTo: async (offset: number) => {
      await pane.redraw({ ...PANE.props, scroll: { offset, bodyRows: BODY_ROWS } })
      await clock.settle()
    },
    whileABatchWaits: async (draw: () => Promise<void>) => {
      let release = () => {}
      w.panesHold = new Promise<void>(resolve => (release = resolve))
      await draw()
      w.panesHold = undefined
      release()
      await clock.settle()
    },
    addWithSlowSave: async (what: string) => {
      let release = () => {}
      const held = new Promise<void>(resolve => (release = resolve))
      w.storeSetHold = async (key, value) => {
        if (key.startsWith('s:') && JSON.stringify(value).includes(what)) await held
      }
      w.statusReply = `DECIDED: ${what}`
      await $.prompt.submit({ text: 'go on', wait: false, origin: { kind: 'composer' } })
      const turn = $.turn.complete({
        answer: 'Chosen.',
        durationMs: 5,
        isAborted: false,
        turnId: 't2',
        reason: 'answer',
      })
      await clock.settle()
      w.storeSetHold = undefined
      release()
      await turn
      await clock.settle()
    },
    readAfter: async (ms: number) => {
      await clock.advance(ms)
      await clock.settle()
      const o = seen as unknown as SessionStatus

      return (o.decided ?? []).filter(d => d.wasListed === true).map(d => d.what)
    },
  }
}

const listedIn = async ($: Engine, on: On, surface: Surface, bodyRows: number) =>
  (await openLists($, on, [{ surface, bodyRows }])).readAfter(LOOK_MIN_MS)

const SHORT_AND_TALL = [
  { surface: 'terminal', bodyRows: 14 },
  { surface: 'desktop', bodyRows: 400 },
] as const

for (const surface of ['terminal', 'desktop'] as const)
  test(`the ${surface} pane counts as read only the choices whose own line was in its window`, async ($, on) => {
    const short = await listedIn($, on, surface, surface === 'terminal' ? 14 : 20)
    expect(short.length).toBeGreaterThan(0)
    expect(short.length).toBeLessThan(DECIDED_KEPT)
    expect(short).toContain(`Choice ${DECIDED_KEPT} stays`)
    expect(short).not.toContain('Choice 1 stays')
  })

for (const surface of ['terminal', 'desktop'] as const)
  test(`the ${surface} pane counts as read every choice of an open list its window holds`, async ($, on) => {
    expect(await listedIn($, on, surface, 400)).toHaveLength(DECIDED_KEPT)
  })

test('the terminal pane counts as read the choices below one written in wide characters', async ($, on) => {
  const lists = await openLists($, on, [{ surface: 'terminal', bodyRows: 400 }], '選択 🔍')
  expect(await lists.readAfter(LOOK_MIN_MS)).toHaveLength(DECIDED_KEPT)
})

test('two panes of one session with different heights settle, and a choice in view in either counts as read', async ($, on) => {
  const lists = await openLists($, on, SHORT_AND_TALL)
  expect(lists.writes()).toBeLessThan(MOST_WRITES)
  expect(await lists.readAfter(LOOK_MIN_MS)).toHaveLength(DECIDED_KEPT)
  expect(lists.writes()).toBeLessThan(MOST_WRITES)
})

for (const surface of ['terminal', 'desktop'] as const)
  test(`a ${surface} pane drawn at one height after another writes nothing as choices come into view and leave it`, async ($, on) => {
    const lists = await openLists($, on, [{ surface, bodyRows: 400 }])
    const opened = lists.writes()
    for (const bodyRows of [surface === 'terminal' ? 14 : 20, 400, surface === 'terminal' ? 14 : 20]) {
      await lists.panes[0]?.redraw({ ...PANE.props, scroll: { offset: 0, bodyRows } })
      await lists.settle()
    }
    expect(lists.writes()).toBe(opened)
    const read = await lists.readAfter(LOOK_MIN_MS)
    expect(read).toContain(`Choice ${DECIDED_KEPT} stays`)
    expect(read).not.toContain('Choice 1 stays')
  })

for (const surface of ['terminal', 'desktop'] as const)
  test(`a choice that joins an open list in the ${surface} pane counts as read, also when its save ends after the draw`, async ($, on) => {
    const lists = await openLists($, on, [{ surface, bodyRows: 400 }])
    await lists.readAfter(MINUTE_MS)
    await lists.addWithSlowSave('Late choice stays')
    expect(await lists.readAfter(LOOK_MIN_MS)).toContain('Late choice stays')
  })

for (const surface of ['terminal', 'desktop'] as const)
  test(`the ${surface} pane counts no choice as read that a late batch said was in view after the list scrolled away`, async ($, on) => {
    const lists = await openLists($, on, [{ surface, bodyRows: BODY_ROWS }])
    await lists.scrollTo(PAST_THE_LIST)
    await lists.readAfter(LOOK_MIN_MS / 2)
    await lists.whileABatchWaits(async () => {
      await lists.scrollTo(0)
      await lists.scrollTo(PAST_THE_LIST)
    })
    expect(await lists.readAfter(LOOK_MIN_MS)).toEqual([])
  })

test('a pane whose app left the session no longer holds its choices in view', async ($, on) => {
  const lists = await openLists($, on, SHORT_AND_TALL)
  await lists.panes[1]?.unmount()
  await $.session.detach({ surface: 'desktop', clientId: 'desktop:default', reason: 'detach' })
  const read = await lists.readAfter(2 * LOOK_MIN_MS)
  expect(read).toContain(`Choice ${DECIDED_KEPT} stays`)
  expect(read).not.toContain('Choice 1 stays')
})

type OpenLists = Awaited<ReturnType<typeof openLists>>

const LIST_LEFT: readonly [string, (lists: OpenLists) => Promise<void>][] = [
  ['the list is shut', lists => lists.shut()],
  ['the list empties', lists => lists.empty()],
  ['another tab is shown', lists => lists.show('needsYou')],
  ['help is shown', lists => lists.show('help')],
]

for (const surface of ['terminal', 'desktop'] as const)
  for (const [when, leave] of LIST_LEFT) {
    test(`the ${surface} pane stops sending events once ${when}`, async ($, on) => {
      const lists = await openLists($, on, [{ surface, bodyRows: 400 }])
      await leave(lists)
      expect(lists.uiReads()).toBeLessThan(MOST_UI_READS)
    })

    test(`the ${surface} pane beside a hidden one stops sending events once ${when}`, async ($, on) => {
      const other = surface === 'terminal' ? 'desktop' : 'terminal'
      const lists = await openLists($, on, [
        { surface, bodyRows: 400 },
        { surface: other, bodyRows: 400 },
      ])
      await lists.panes[1]?.unmount()
      await leave(lists)
      expect(lists.uiReads()).toBeLessThan(MOST_UI_READS)
    })
  }
