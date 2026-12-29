import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Session } from '../types'
import { SESSION_VERSION } from '../core/domain/session-version'
import { PRESS_GUARD_MS, SETTLED_MS } from '../core/view/timing'
import { statusPage } from '../core/view/status-page'
import { w, world } from './hooks-world'
import { offerWorld, READY, START_IMPORT } from './milestone-offer-world'
import { PANE, replyField, selectRow, SAVED_SESSION, promptIn } from './hooks-helpers'

test('a session saved with no version, mid-turn, by a process that ended loads with no turn running, its Done message goes, and its next save writes the session version', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let session: Parameters<typeof statusPage>[0] | null = null
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    session = e.value as never
    return next(e)
  })
  const task = {
    ...SAVED_SESSION.ledger.items[0]!,
    kind: 'task',
    label: null,
    ask: 'Sign in to npm',
    options: [],
    rec: null,
  }
  w.stored.set(
    's:session-1',
    JSON.stringify({
      ...SAVED_SESSION,
      ledger: { ...SAVED_SESSION.ledger, items: [task] },
      presence: { isTurnRunning: true },
    }),
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(session!.presence.isTurnRunning).toBe(false)
  const pane = await $.ui.mount(PANE)
  await selectRow(pane, 'i1')
  await clock.advance(PRESS_GUARD_MS)
  await pane.press({ key: 'done-i1' })
  await clock.advance(SETTLED_MS)
  expect(w.sent).toEqual(['Done: Sign in to npm'])
  expect(JSON.parse(w.stored.get('s:session-1')!).version).toBe(SESSION_VERSION)
})

test('resuming a session waits for its in-flight save before loading it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'old request', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'Old reply.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()

  let entered!: () => void
  let release!: () => void
  const inSet = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  w.storeSetHold = async key => {
    if (key !== 's:session-1') return
    w.storeSetHold = undefined
    entered()
    await held
  }
  const adding = $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'New finding',
    detail: 'New detail.',
  })
  await inSet
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  const clearing = promptIn($, 'session-2')
  await clock.settle()
  await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
  let loaded = false
  const loading = promptIn($, 'session-1').then(() => {
    loaded = true
  })
  await clock.settle()
  expect(loaded).toBe(false)
  release()
  await Promise.all([clearing, loading, adding])
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-findings' })
  expect(await pane.find({ text: /New finding/ })).toBeDefined()
})

test('a record during a switch joins the new saved rows without replacing the old conversation', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  w.stored.set('s:session-2', JSON.stringify(SAVED_SESSION))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  let release = () => {}
  const blocked = new Promise<void>(resolve => {
    release = resolve
  })
  w.storeHold = () => blocked
  const loading = promptIn($, 'session-2')
  await clock.settle()
  const adding = $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Sign in to npm' } as never)
  await clock.settle()
  release()
  await Promise.all([loading, adding])
  await clock.settle()
  const questions = (id: string) =>
    JSON.parse(w.stored.get(`s:${id}`) ?? '{}').ledger.items.map((i: { ask: string }) => i.ask)
  expect(questions('session-1')).toEqual(['Use Node or Python?'])
  expect(questions('session-2')).toEqual(['Use Node or Python?', 'Sign in to npm'])
})

test('a delayed saved-session read cannot replace a newer conversation', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const savedFor = (ask: string) => ({
    ...SAVED_SESSION,
    ledger: { ...SAVED_SESSION.ledger, items: [{ ...SAVED_SESSION.ledger.items[0]!, ask }] },
  })
  w.stored.set('s:session-2', JSON.stringify(savedFor('Second session question?')))
  w.stored.set('s:session-3', JSON.stringify(savedFor('Third session question?')))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  let entered!: () => void
  let release!: () => void
  const inRead = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  let heldOnce = false
  w.storeHold = async () => {
    if (!heldOnce) {
      heldOnce = true
      entered()
      await held
    }
  }
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  const loadingOld = promptIn($, 'session-2')
  await inRead
  await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
  await promptIn($, 'session-3')
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /Third session question/ })).toBeDefined()
  release()
  await loadingOld
  await clock.settle()
  expect(await pane.find({ text: /Third session question/ })).toBeDefined()
  expect(await pane.find({ text: /Second session question/ })).toBeUndefined()
})

test('a delayed saved-session application cannot poison the next load', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const savedFor = (ask: string) => ({
    ...SAVED_SESSION,
    ledger: { ...SAVED_SESSION.ledger, items: [{ ...SAVED_SESSION.ledger.items[0]!, ask }] },
  })
  w.stored.set('s:session-2', JSON.stringify(savedFor('Second session question?')))
  w.stored.set('s:session-3', JSON.stringify(savedFor('Third session question?')))
  let entered!: () => void
  let release!: () => void
  const afterWrite = new Promise<void>(resolve => (entered = resolve))
  const held = new Promise<void>(resolve => (release = resolve))
  let holdNext = false
  on('state.set', { plugin: 'inbox', key: 'unreadable' } as const, async (_$, e, next) => {
    const result = await next(e)
    if (holdNext) {
      holdNext = false
      entered()
      await held
    }
    return result
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.session.end({ reason: 'clear', sessionId: 'session-1', resume: { id: 'session-1' } })
  holdNext = true
  const loadingOld = promptIn($, 'session-2')
  await afterWrite
  await $.session.end({ reason: 'resume', sessionId: 'session-2', resume: { id: 'session-2' } })
  const loadingNew = promptIn($, 'session-3')
  release()
  await Promise.all([loadingOld, loadingNew])
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  expect(await pane.find({ text: /Third session question/ })).toBeDefined()
  expect(await pane.find({ text: /Second session question/ })).toBeUndefined()
})

test('a tool call after a hot reload, before the load converts the ledger, still applies', async ($, on) => {
  mock.clock(on, { now: 1 })
  world($, on, [])
  let strip = false
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    if (!strip) return next(e)
    const { closedFindings, ...old } = e.value.ledger as unknown as Record<string, unknown>
    return next({ ...e, value: { ...e.value, ledger: old as never } })
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'README is stale',
    detail: 'Old.',
  })
  strip = true
  await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'Second',
    detail: 'Two.',
  })
  strip = false
  const r = await $.tool.call({ tool: 'mcp__inbox__close', id: 'f1', reason: 'fixed' } as never)
  expect(r.result).toBe('Closed the finding "README is stale". Name it by what it says, never by its id.')
})

test('a 0.6.0 state loads into the controller once: its tab, cursor, open field and draft, folds and shown options carry over', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.paneState = { isShown: true, isFocused: true }
  const second = { ...SAVED_SESSION.ledger.items[0], id: 'i2', label: '2', ask: 'Which version?' }
  w.stored.set(
    's:session-1',
    JSON.stringify({
      ...SAVED_SESSION,
      ledger: { ...SAVED_SESSION.ledger, items: [...SAVED_SESSION.ledger.items, second], nextId: 3 },
    }),
  )
  const old: Record<string, unknown> = {
    tab: 'needsYou',
    page: null,
    selection: {
      needsYou: { id: 'i2', index: 1, openedAt: 950_000 },
      findings: { id: null, index: 0, openedAt: 0 },
      prs: { id: null, index: 0, openedAt: 0 },
    },
    statusSelection: null,
    typing: 'i2',
    drafts: { i2: { text: 'Python 3.12', since: 950_000 } },
    discarded: {},
    shown: { tab: 'needsYou', isDemo: false, since: 950_000 },
    notes: {},
    unfolded: ['task'],
    closedAll: [],
    statusUnfolded: ['more-open-work'],
    optionsShown: ['i1'],
    isHelpShown: false,
  }
  for (const [key, value] of Object.entries(old))
    on('state.get', { plugin: 'inbox', key } as never, () => ({ value: { value, version: 1 } as never }))
  const writes: unknown[] = []
  on('state.set', { plugin: 'inbox', key: 'ui' } as const, (_$, e, next) => {
    writes.push(e.value)
    return next(e)
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await clock.settle()
  const ui = writes.at(-1) as Record<string, unknown> & { selection: { needsYou: { id: string | null } } }
  expect({
    tab: ui.tab,
    cursor: ui.selection.needsYou.id,
    typing: ui.typing,
    drafts: ui.drafts,
    statusUnfolded: ui.statusUnfolded,
    optionsShown: ui.optionsShown,
  }).toEqual({
    tab: 'needsYou',
    cursor: 'i2',
    typing: 'i2',
    drafts: { i2: { text: 'Python 3.12', since: 950_000 } },
    statusUnfolded: ['more-open-work'],
    optionsShown: ['i1'],
  })
  expect(await replyField(pane, 'i2')).toBeDefined()
})

test('typed prompts count as turns the person started, and prompts from another agent or another mod do not', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const ledger = { ...SAVED_SESSION.ledger, turn: 5, personTurns: [4] }
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, ledger }))
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  await promptIn($, 'session-1', '<hc from="t9">CI is green</hc>')
  const origin = { kind: 'plugin', name: 'other', asUser: true } as const
  await $.prompt.submit({ text: 'Check the build', wait: false, origin } as never)
  await promptIn($, 'session-1', 'Use Node')
  await clock.settle()

  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect([saved.ledger.turn, saved.ledger.personTurns]).toEqual([8, [4, 8]])
})

test('a record after a start that read no conversation id loads the conversation the engine now names and saves into it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  w.sessionId = ''
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  w.sessionId = 'session-1'
  const r = await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Sign in to npm' } as never)
  await clock.settle()

  expect(r.result).toStartWith('Recorded.')
  expect(w.stored.has('s:')).toBe(false)
  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect(saved.ledger.items.map((i: { ask: string }) => i.ask)).toEqual(['Use Node or Python?', 'Sign in to npm'])
})

test("a prompt that loads the conversation while the minute's tick loads it too saves the prompt into that conversation", async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.stored.set('s:session-1', JSON.stringify(SAVED_SESSION))
  w.sessionId = ''
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const releases: (() => void)[] = []
  w.storeHold = () => new Promise<void>(release => releases.push(release))
  const prompt = promptIn($, 'session-1', 'Use Node')
  await clock.advance(60_000)
  w.storeHold = undefined
  for (const release of releases) release()
  await prompt
  await clock.settle()

  expect(w.stored.has('s:')).toBe(false)
  const saved = JSON.parse(w.stored.get('s:session-1') ?? '{}')
  expect([saved.turn.person, saved.ledger.items.map((i: { ask: string }) => i.ask)]).toEqual([
    'Use Node',
    ['Use Node or Python?'],
  ])
})

test('a session that quit with a command still running loads with the row that offers the next phase', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const quit = await offerWorld()
  await quit.turn({ ledger: READY, isWorkLeft: true })
  expect(quit.rows()).toEqual([])
  w.stored.set('s:session-1', JSON.stringify({ ...SAVED_SESSION, ...quit.read() }))
  const loaded: string[][] = []
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    const { ledger } = e.value as unknown as Session
    if (ledger.milestoneOffer) loaded.push(ledger.items.map(i => i.ask))
    return next(e)
  })

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()
  expect(loaded[0]).toEqual([START_IMPORT])
})
