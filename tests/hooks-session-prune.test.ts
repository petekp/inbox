import { expect, mock, type Engine } from 'claude-code/testing'
import { test } from './test-with-timeout'
import { KEPT_SESSIONS } from '../core/domain/ledger'
import { storedLength, w, world } from './hooks-world'
import { SAVED_SESSION } from './hooks-helpers'
import { SESSION_VERSION } from '../core/domain/session-version'
import { DISMISSED_VIEW_KEPT_MS } from '../core/view/pr-views'
import { prMarkId } from '../core/view/pr-rows'
import { PRESS_POLL_MS } from '../core/remote/herdr-app'
import { pressFileText } from '../core/remote/herdr-press-write'
import { RESUMING_REMOTE_ACTIONS } from '../core/remote/remote-actions'
import type { RowPress } from '../core/domain/presses'
import { NO_HOLDS } from '../core/view/timing'

const FINDING = {
  tool: 'mcp__inbox__record',
  kind: 'finding',
  finding_kind: 'issue',
  title: 'Retry loop never backs off',
  detail: 'The fetch retry spins with no delay.',
} as const

const saveOf = (savedAt: number, filler = '') => JSON.stringify({ savedAt, ledger: SAVED_SESSION.ledger, filler })

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, n) => `${prefix}-${n + 1}`)

const filesOf = (sessionIds: string[]) => [
  { pid: 100, sessionId: 'session-1' },
  ...sessionIds.map((sessionId, n) => ({ pid: 200 + n, sessionId })),
]

async function firstSave($: Engine, clock: { settle: () => Promise<void> }) {
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.prompt.submit({ text: 'new request', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({ answer: 'New reply.', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' })
  await clock.settle()
}

test('a prune keeps every running session’s save however many run, and the newest ended ones up to the count', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  const running = ids('running', KEPT_SESSIONS + 5)
  const ended = ids('ended', KEPT_SESSIONS + 2)
  running.forEach((id, n) => w.stored.set(`s:${id}`, saveOf(n + 1)))
  ended.forEach((id, n) => w.stored.set(`s:${id}`, saveOf(100 + n)))
  w.sessionFiles = filesOf([...running, 'exited'])
  w.endedPids = [200 + running.length]
  w.stored.set('s:exited', saveOf(99))
  const logOf = (id: string) => `/state/inbox/claude-code/${id}.commands.json`
  const logged = ['exited', 'ended-2', 'ended-3', 'running-1']
  logged.forEach(id => {
    w.written[logOf(id)] = '{}'
  })

  await firstSave($, clock)
  expect(logged.filter(id => logOf(id) in w.written)).toEqual(['ended-3', 'running-1'])
  expect(running.filter(id => !w.stored.has(`s:${id}`))).toEqual([])
  expect(['exited', ...ended].filter(id => !w.stored.has(`s:${id}`))).toEqual(['exited', 'ended-1', 'ended-2'])
  expect(w.stored.has('s:session-1')).toBe(true)
})

test('when ps cannot run, every session with a file counts as running', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const others = ids('other', KEPT_SESSIONS + 1)
  others.forEach((id, n) => w.stored.set(`s:${id}`, saveOf(n + 1)))
  w.sessionFiles = filesOf(others)
  w.endedPids = others.map((_, n) => 200 + n)
  w.isPsMissing = true

  await firstSave($, clock)
  expect(others.filter(id => !w.stored.has(`s:${id}`))).toEqual([])
})

test('when no session file names this session, cleanup leaves all conversations intact', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const others = ids('other', KEPT_SESSIONS + 1)
  others.forEach((id, n) => w.stored.set(`s:${id}`, saveOf(n + 1)))
  w.sessionFiles = filesOf(others).slice(1)

  await firstSave($, clock)
  expect(others.filter(id => !w.stored.has(`s:${id}`))).toEqual([])
})

test('a partial process record protects the save and command log until the process exits, then cleanup retries', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  const others = ids('other', KEPT_SESSIONS + 1)
  others.forEach((id, n) => w.stored.set(`s:${id}`, saveOf(n + 1)))
  w.written['/tmp/claude-config/sessions/100.json'] = JSON.stringify({ pid: 100, sessionId: 'session-1' })
  w.written['/tmp/claude-config/sessions/200.json'] = '{'
  const log = '/state/inbox/claude-code/other-1.commands.json'
  w.written[log] = 'kept'

  await firstSave($, clock)
  expect(w.stored.has('s:other-1')).toBe(true)
  expect(w.written[log]).toBe('kept')
  w.endedPids = [200]
  await $.tool.call({ ...FINDING, title: 'Slow response' })
  await clock.settle()
  expect(w.stored.has('s:other-1')).toBe(true)
  await clock.advance(60_000)
  w.psExitCode = 1
  await $.tool.call(FINDING)
  await clock.settle()
  expect(w.stored.has('s:other-1')).toBe(true)
  expect(w.written[log]).toBe('kept')
  w.psExitCode = undefined
  await clock.advance(60_000)
  await $.tool.call({ ...FINDING, title: 'Read timeout' })
  await clock.settle()
  expect(w.stored.has('s:other-1')).toBe(false)
  expect(w.written[log]).toBeUndefined()
})

test('a full store makes room by deleting ended sessions’ saves oldest first, never a running one, and the save lands', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const filler = 'x'.repeat(50_000)
  w.stored.set('s:running-1', saveOf(1, filler))
  w.stored.set('s:ended-1', saveOf(2, filler))
  w.stored.set('s:ended-2', saveOf(3, filler))
  w.sessionFiles = filesOf(['running-1'])
  await firstSave($, clock)
  w.storeLimit = storedLength()

  const r = await $.tool.call({
    tool: 'mcp__inbox__record',
    kind: 'finding',
    finding_kind: 'issue',
    title: 'Retry loop never backs off',
    detail: 'The fetch retry spins with no delay.',
  })
  expect(r.result).toBe(
    'Recorded. The user sees it in the Finds tab of the /inbox pane. Its close id is f3. A close id is only for the inbox tools. Never write one in a reply. Unless it is a workaround or a part of your change you could not check, name it in your reply in one sentence of 20 words or fewer, such as "Also noted: log rotation never deletes old files.", and say nothing else about it, not even that you left it alone. Its detail holds the rest.',
  )
  expect(w.stored.get('s:session-1')).toContain('Retry loop never backs off')
  expect(['running-1', 'ended-1', 'ended-2'].filter(id => w.stored.has(`s:${id}`))).toEqual(['running-1', 'ended-2'])
})

const SUMMARIES = '/state/inbox/summaries'
const summaryOf = (id = 'session-1') => JSON.parse(w.written[`${SUMMARIES}/claude-code-${id}.json`] ?? 'null')
const pathsIn = (folder: string) =>
  Object.keys(w.written)
    .filter(path => path.startsWith(`${folder}/`))
    .sort()

test('each publish writes the conversation’s session summary with its pid and removes those of Claude Code processes that ended, and the end removes it and the registry entry an earlier build wrote', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf(['other'])
  w.endedPids = [200]

  await firstSave($, clock)
  const summary = summaryOf()
  expect(summary).toMatchObject({
    client: 'claude-code',
    sessionId: 'session-1',
    pid: 100,
    project: '/tmp/project',
    name: 'project',
    role: 'standalone',
    capabilities: { canFocus: false, remoteActions: RESUMING_REMOTE_ACTIONS },
  })
  w.written[`${SUMMARIES}/claude-code-other.json`] = JSON.stringify({ ...summary, sessionId: 'other', pid: 200 })
  w.written[`${SUMMARIES}/omp-other.json`] = JSON.stringify({ ...summary, client: 'omp', sessionId: 'other', pid: 200 })
  w.written['/state/inbox/registry/claude-code-session-1.json'] = '{}'

  await $.tool.call(FINDING)
  await clock.settle()
  expect(pathsIn(SUMMARIES)).toEqual([`${SUMMARIES}/claude-code-session-1.json`, `${SUMMARIES}/omp-other.json`])

  await $.session.end({ reason: 'other', sessionId: 'session-1' } as never)
  await clock.settle()
  expect(pathsIn('/state/inbox')).toEqual([`${SUMMARIES}/omp-other.json`])
})

test('with no Claude Code process of its own, a publish leaves the summary another process wrote for the conversation', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = [
    { pid: 300, sessionId: 'session-1' },
    { pid: 301, sessionId: 'session-1' },
  ]
  const other = JSON.stringify({ sessionId: 'session-1', pid: 300 })
  w.written[`${SUMMARIES}/claude-code-session-1.json`] = other

  await firstSave($, clock)
  expect(w.written[`${SUMMARIES}/claude-code-session-1.json`]).toBe(other)
})

test('a summary write whose move fails removes its temporary file and logs why', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf([])
  w.isMoveFailing = true

  await firstSave($, clock)
  expect(pathsIn(SUMMARIES)).toEqual([])
  expect(
    w.logged.some(text => text.includes('session summary could not be written') && text.includes('rename failed')),
  ).toBe(true)
})

test('the first summary write removes the temporary files hosts left over a minute ago, in the summary folder and the registry folder earlier builds wrote', async ($, on) => {
  const now = 1_000_000_000_000
  const clock = mock.clock(on, { now })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf([])
  const registry = '/state/inbox/registry'
  const earlier = (id: string, at: number, count: number) =>
    `${registry}/claude-code-${id}.json.${at.toString(36)}-${count}.tmp`
  const leftovers = [
    earlier('session-1', now - 120_000, 1),
    earlier('other', 5, 7),
    `${SUMMARIES}/codex-other.json.${now - 61_000}.abc.tmp`,
  ]
  const kept = [
    earlier('recent', now - 1_000, 2),
    `${SUMMARIES}/omp-other.json.${now - 1_000}.abc.tmp`,
    `${registry}/claude-code-unreadable.json`,
    `${registry}/notes.tmp`,
  ]
  for (const path of [...leftovers, ...kept]) w.written[path] = '{}'

  await firstSave($, clock)
  expect(pathsIn('/state/inbox')).toEqual([...kept, `${SUMMARIES}/claude-code-session-1.json`].sort())
})

test('a press a scoped inbox wrote is applied while the summary names this process, and the summary says how each press went', async ($, on) => {
  const now = 1_000_000
  const clock = mock.clock(on, { now })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf([])
  const folder = '/state/inbox/presses/session-1'
  const pressAt = (pressId: string, press: RowPress, pressedAt: number) => {
    w.written[`${folder}/${pressId}.json`] = pressFileText(pressId, pressedAt, press, NO_HOLDS)
  }
  const outcomes = () => summaryOf().pressOutcomes as Record<string, { outcome: string }>

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Ship it' })
  await clock.settle()
  const id = summaryOf().asks[0].id as string
  pressAt(`${now}-a-1`, { action: 'done', id }, now)
  pressAt(`${now}-b-1`, { action: 'done', id: 'gone' }, now)
  pressAt(`${now}-c-1`, { action: 'previews', id }, now)
  pressAt(`${now - 200_000}-d-1`, { action: 'dismiss', id }, now - 200_000)
  await clock.advance(PRESS_POLL_MS)
  await clock.settle()

  expect(pathsIn(folder)).toEqual([])
  expect(summaryOf().counts.needsYou).toBe(0)
  expect(Object.fromEntries(Object.entries(outcomes()).map(([pressId, o]) => [pressId, o.outcome]))).toEqual({
    [`${now}-a-1`]: 'applied',
    [`${now}-b-1`]: 'stale',
    [`${now}-c-1`]: 'refused',
    [`${now - 200_000}-d-1`]: 'expired',
  })
})

test('the summary moves a finding to the handed-off list at its Fix press and keeps it there once the Fix has left the Finds tab', async ($, on) => {
  const now = 1_000_000
  const clock = mock.clock(on, { now })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf([])
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await $.tool.call(FINDING)
  await clock.settle()
  const lists = () => ({ findings: summaryOf().findings.length, handedOff: summaryOf().handedOff })
  expect(lists()).toEqual({ findings: 1, handedOff: [] })

  const pressId = `${now}-a-1`
  const press: RowPress = { action: 'address', id: 'f1' }
  w.written[`/state/inbox/presses/session-1/${pressId}.json`] = pressFileText(pressId, now, press, NO_HOLDS)
  await clock.advance(PRESS_POLL_MS)
  await clock.settle()
  const handedOff = [{ id: 'f1', kind: 'finding', title: FINDING.title, at: now, isDone: false }]
  expect(lists()).toEqual({ findings: 0, handedOff })

  await clock.advance(60_000)
  await clock.settle()
  expect(w.sent.at(-1)).toContain('Please address this finding you recorded')
  expect(lists()).toEqual({ findings: 0, handedOff })
})

test('a press a scoped inbox wrote before the conversation loaded is read once the summary names this process, before the poll', async ($, on) => {
  const now = 1_000_000
  const clock = mock.clock(on, { now })
  world($, on, [], { XDG_STATE_HOME: '/state' })
  w.sessionFiles = filesOf([])
  const folder = '/state/inbox/presses/session-1'
  const pressId = `${now}-a-1`
  w.written[`${folder}/${pressId}.json`] = pressFileText(pressId, now, { action: 'done', id: 'gone' }, NO_HOLDS)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  expect(pathsIn(folder)).toEqual([])
  expect(summaryOf().pressOutcomes[pressId].outcome).toBe('stale')
})

test('with no pane shown, each write keeps a dismissed PR’s view for a minute after the Dismiss, then drops it', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.isGhMissing = true
  const ref = 'acme/app#3'
  const view = {
    ref,
    number: 3,
    title: 'Retry the export',
    url: 'https://github.com/acme/app/pull/3',
    isDraft: false,
    state: 'OPEN',
    base: 'main',
    mergeable: 'MERGEABLE',
    reviewDecision: null,
    checks: [],
    threads: [],
    isYours: true,
    error: null,
    fetchedAt: 990_000,
    wasSeenOpen: true,
  }
  const dismissedAt = 999_000
  w.stored.set(
    's:session-1',
    JSON.stringify({
      ...SAVED_SESSION,
      version: SESSION_VERSION,
      prViews: { views: { [ref]: view }, branchRef: null, isFetching: false },
      lastActions: { [prMarkId(ref)]: { kind: 'mark', action: 'pr-dismiss', text: 'Dismissed', at: dismissedAt } },
    }),
  )
  const savedViews = () => Object.keys(JSON.parse(w.stored.get('s:session-1') ?? '{}').prViews.views)
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await clock.settle()

  await $.tool.call(FINDING)
  expect(savedViews()).toEqual([ref])

  await clock.advance(dismissedAt + DISMISSED_VIEW_KEPT_MS - 1_000_000)
  await $.tool.call({ ...FINDING, title: 'Export drops the last row' })
  expect(savedViews()).toEqual([])
})
