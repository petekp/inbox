import { expect, mock } from 'claude-code/testing'
import { test } from './test-with-timeout'
import type { Engine, MockClock } from 'claude-code/testing'
import { w, world } from './hooks-world'
import { PANE } from './hooks-helpers'
import { BLOCKED_PR } from './session-helpers'
import { prSharedStore } from '../hooks/mod/mod-pr-shared'
import type { PrShared } from '../core/domain/pr-fetch'
import { PRESS_POLL_MS } from '../core/remote/herdr-app'

const PR_12_VIEW = JSON.stringify({
  number: 12,
  title: 'Linked work',
  url: 'https://github.com/acme/greet/pull/12',
  isDraft: false,
  state: 'OPEN',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  statusCheckRollup: [],
})
const isPr12View = (argv: readonly string[]) => argv.includes('view') && argv.includes('12')
const NO_THREADS = {
  match: (argv: readonly string[]) => argv.includes('graphql'),
  stdout: JSON.stringify({ data: { repository: { pullRequest: { reviewThreads: { nodes: [] } } } } }),
}

async function linkPr12($: Engine) {
  await $.prompt.submit({ text: 'open the PR', wait: false, origin: { kind: 'composer' } })
  await $.turn.complete({
    answer: 'Opened https://github.com/acme/greet/pull/12.',
    durationMs: 5,
    isAborted: false,
    turnId: 't1',
    reason: 'answer',
  })
}

async function minutes(clock: MockClock, count: number) {
  for (let n = 0; n < count * 4; n++) {
    await clock.advance(15_000)
    await clock.settle()
  }
}

test('while the PRs tab shows, the poll fetches the PRs again between 2 and 2.5 minutes after the last fetch, though each fetch takes 3 seconds', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const startedAt: number[] = []
  w.ghAnswers.push(
    {
      match: isPr12View,
      stdout: PR_12_VIEW,
      hold: async () => {
        startedAt.push(clock.now())
        await clock.sleep(3000)
      },
    },
    NO_THREADS,
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  const pane = await $.ui.mount(PANE)
  w.paneState = { isShown: true, isFocused: true }
  await pane.press({ key: 'tab-prs' })
  await clock.advance(3000)
  await clock.settle()
  const firstPoll = startedAt.length
  await minutes(clock, 10)
  const gaps = startedAt.slice(firstPoll - 1).flatMap((at, n, all) => (n === 0 ? [] : [at - all[n - 1]!]))

  expect(gaps.length).toBeGreaterThanOrEqual(4)
  for (const gap of gaps) {
    expect(gap).toBeGreaterThanOrEqual(120_000)
    expect(gap).toBeLessThanOrEqual(150_000)
  }
})

for (const isShown of [true, false])
  test(`while the Status ${isShown ? 'shows' : 'is hidden'}, an open PR is read ${isShown ? 'every 2 to 2.5' : 'at most every 10'} minutes, also once the person has been away a while`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    const startedAt: number[] = []
    w.ghAnswers.push(
      { match: isPr12View, stdout: PR_12_VIEW, hold: async () => void startedAt.push(clock.now()) },
      NO_THREADS,
    )

    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    await linkPr12($)
    const pane = await $.ui.mount(PANE)
    w.paneState = { isShown, isFocused: isShown }
    await pane.press({ key: 'tab-overview' })
    await clock.settle()
    const from = startedAt.length - 1
    await minutes(clock, 40)
    const reads = startedAt.slice(from)
    const gaps = reads.flatMap((at, n) => (n === 0 ? [] : [at - (reads[n - 1] ?? at)]))

    if (isShown) {
      expect(gaps.length).toBeGreaterThanOrEqual(15)
      expect(Math.max(...gaps)).toBeLessThanOrEqual(150_000)
    } else {
      expect(gaps.length).toBeLessThanOrEqual(2)
    }
  })

test('a terminal left open on its Status stops reading an open PR after 4 hours with nothing typed or pressed, and reads again once the person is back', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let reads = 0
  w.ghAnswers.push({ match: isPr12View, stdout: PR_12_VIEW, hold: async () => void reads++ }, NO_THREADS)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  const pane = await $.ui.mount(PANE)
  w.paneState = { isShown: true, isFocused: true }
  await pane.press({ key: 'tab-overview' })
  await minutes(clock, 10)
  const whileHere = reads
  await clock.advance(4 * 60 * 60_000)
  await clock.settle()
  const onceGone = reads
  await minutes(clock, 30)
  const afterGone = reads
  await $.prompt.submit({ text: 'is it in?', wait: false, origin: { kind: 'composer' } })
  await minutes(clock, 3)

  expect(whileHere).toBeGreaterThanOrEqual(4)
  expect(afterGone).toBe(onceGone)
  expect(reads).toBeGreaterThan(afterGone)
})

test('while Herdr shows the Status of the session’s coordinator, a hidden session reads its open PR every 10 to 10.5 minutes, also once the person has been away a while', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' })
  const startedAt: number[] = []
  w.ghAnswers.push(
    { match: isPr12View, stdout: PR_12_VIEW, hold: async () => void startedAt.push(clock.now()) },
    NO_THREADS,
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  await clock.settle()
  const from = startedAt.length - 1
  for (let n = 0; n < 60 * 4; n++) {
    const statusShown = { at: clock.now(), isOnCoordinatorPage: true }
    w.written[`/app/inbox/presses/session-1/c${n}.json`] = JSON.stringify({ format: 1, id: `c${n}`, statusShown })
    await clock.advance(15_000)
    await clock.settle()
  }
  const reads = startedAt.slice(from)
  const gaps = reads.flatMap((at, n) => (n === 0 ? [] : [at - (reads[n - 1] ?? at)]))

  expect(gaps.length).toBeGreaterThanOrEqual(5)
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(600_000)
  expect(Math.max(...gaps)).toBeLessThanOrEqual(630_000)
})

test('in a Herdr app terminal, a press is applied while a PR read that a Status report asked for still runs, and a second report starts no other read', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [], { HC_TERMINAL_ID: 't1', HERDR_APP_HOME: '/app', HOME: '/home/person' })
  let started = 0
  let ended = 0
  w.ghAnswers.push(
    {
      match: isPr12View,
      stdout: PR_12_VIEW,
      hold: async () => {
        started++
        await clock.sleep(18_000)
        ended++
      },
    },
    NO_THREADS,
  )
  const tasks = (): { id: string; kind: string }[] =>
    JSON.parse(w.written['/app/inbox/sessions/session-1.json'] ?? '{}').session.ledger.items.filter(
      (i: { kind: string }) => i.kind === 'task',
    )
  const send = (id: string, file: object) => {
    w.written[`/app/inbox/presses/session-1/${id}.json`] = JSON.stringify({ format: 1, id, ...file })
  }

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  await $.tool.call({ tool: 'mcp__inbox__record', kind: 'task', ask: 'Ship it' })
  await minutes(clock, 4)
  const before = started
  expect([ended, tasks().length]).toEqual([before, 1])
  const holds = { replies: {}, discarded: {}, shownSince: null }
  send('p1', { statusShown: { at: clock.now() } })
  send('p2', { statusShown: { at: clock.now() } })
  send('p3', { pressedAt: clock.now() + 1, press: { action: 'done', id: tasks()[0]?.id }, holds })
  await clock.advance(PRESS_POLL_MS)
  await clock.settle()

  expect([started, ended]).toEqual([before + 1, before])
  expect(tasks()).toEqual([])
  await clock.advance(60_000)
  await clock.settle()
  expect([started, ended]).toEqual([before + 1, before + 1])
})

for (const isTabShown of [true, false]) {
  const tab = isTabShown ? 'shows' : 'is hidden'
  const most = isTabShown ? 6 : 2

  test(`while the PRs tab ${tab}, a linked PR GitHub cannot read is read at most ${most} times in 10 minutes`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.ghAnswers.push({ match: isPr12View, stdout: '', fails: 'Could not resolve to a PullRequest' }, NO_THREADS)
    const reads = () => w.ran.filter(argv => argv[2] === 'graphql' && argv[4]?.includes('pullRequest(number: 12)'))

    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    const pane = await $.ui.mount(PANE)
    w.paneState = { isShown: isTabShown, isFocused: isTabShown }
    if (isTabShown) await pane.press({ key: 'tab-prs' })
    await clock.settle()
    await linkPr12($)
    await clock.settle()
    expect(reads().length).toBe(1)
    await minutes(clock, 10)

    expect(reads().length).toBeLessThanOrEqual(most)
  })

  test(`while the PRs tab ${tab} and gh is missing, the poll looks for gh at most ${most} times in 10 minutes`, async ($, on) => {
    const clock = mock.clock(on, { now: 1_000_000 })
    world($, on, [])
    w.isGhMissing = true
    const looks = () => w.ran.filter(argv => argv[1] === '--version').length

    await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
    const pane = await $.ui.mount(PANE)
    w.paneState = { isShown: isTabShown, isFocused: isTabShown }
    if (isTabShown) await pane.press({ key: 'tab-prs' })
    await clock.settle()
    await linkPr12($)
    await clock.settle()
    const perLook = looks()
    expect(perLook).toBeGreaterThan(0)
    await minutes(clock, 10)

    expect(looks() / perLook).toBeLessThanOrEqual(most)
  })
}

test('the poll starts no fetch while one runs, so a fetch that takes 20 seconds is followed by the next only 2 minutes after it ends', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  const runs: { startedAt: number; endedAt: number }[] = []
  w.ghAnswers.push(
    {
      match: isPr12View,
      stdout: PR_12_VIEW,
      hold: async () => {
        const startedAt = clock.now()
        await clock.sleep(20_000)
        runs.push({ startedAt, endedAt: clock.now() })
      },
    },
    NO_THREADS,
  )

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  w.paneState = { isShown: true, isFocused: true }
  await pane.press({ key: 'tab-prs' })
  await clock.settle()
  await linkPr12($)
  await minutes(clock, 10)
  const waits = runs.slice(1).map((run, n) => run.startedAt - runs[n]!.endedAt)

  expect(runs.length).toBeGreaterThanOrEqual(4)
  for (const wait of waits) expect(wait).toBeGreaterThanOrEqual(120_000)
})

test('when the save that ends a fetch fails, the poll still fetches the PRs again', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let fetches = 0
  w.ghAnswers.push({ match: isPr12View, stdout: PR_12_VIEW, hold: async () => void fetches++ }, NO_THREADS)
  let isFetching = false
  let isRefusing = false
  let refused = 0
  on('state.set', { plugin: 'inbox', key: 'session' } as const, (_$, e, next) => {
    const written = e.value as { prViews: { isFetching: boolean } }
    if (isRefusing && isFetching && !written.prViews.isFetching) {
      refused++
      return { deny: 'store refused' }
    }
    isFetching = written.prViews.isFetching
    return next(e)
  })
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  const pane = await $.ui.mount(PANE)
  w.paneState = { isShown: true, isFocused: true }
  await pane.press({ key: 'tab-prs' })
  await linkPr12($)
  await clock.settle()
  const before = fetches
  isRefusing = true
  await minutes(clock, 6)

  expect(before).toBeGreaterThan(0)
  expect(refused).toBeGreaterThan(0)
  expect(fetches).toBeGreaterThanOrEqual(before + 2)
})

test('Open PR opens the PR’s page and reads the PR again, so the tab shows a change made on GitHub', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  let title = 'Linked work'
  w.ghAnswers.push(
    {
      match: isPr12View,
      get stdout() {
        return JSON.stringify({ ...JSON.parse(PR_12_VIEW), title })
      },
    },
    NO_THREADS,
  )
  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  await clock.settle()
  const pane = await $.ui.mount(PANE)
  await pane.press({ key: 'tab-prs' })
  await clock.settle()
  expect(await pane.find({ text: /Linked work$/ })).toBeDefined()

  title = 'Linked work, renamed'
  await pane.press({ key: 'open-acme/greet#12' })
  await clock.settle()

  expect(w.ran).toContainEqual(['open', 'https://github.com/acme/greet/pull/12'])
  expect(await pane.find({ text: /Linked work, renamed$/ })).toBeDefined()
})

test('a write of the shared PR views keeps a view another session wrote between its read and its write', async () => {
  const theirs = { ...BLOCKED_PR, ref: 'acme/app#7', fetchedAt: 1_000_000 }
  const ours = { ...BLOCKED_PR, ref: 'acme/greet#12', fetchedAt: 1_000_000 }
  let stored: PrShared = { views: {}, limit: null }
  let version = 1
  let isTheirsWritten = false
  const writeTheirs = () => {
    isTheirsWritten = true
    stored = { ...stored, views: { ...stored.views, [theirs.ref]: theirs } }
    version++
  }
  const shared = prSharedStore({
    store: {
      get: async () => stored,
      set: async (_key, value) => {
        stored = value as PrShared
        version++
      },
      delete: async () => undefined,
      keys: async () => ['gh:shared'],
      versions: async () => ({
        get: async () => {
          const read = { value: stored, version }
          if (!isTheirsWritten) writeTheirs()
          return read
        },
        set: async (_key, value, ifVersion) => {
          if (ifVersion !== version) return { isSet: false }
          stored = value as PrShared
          version++
          return { isSet: true }
        },
      }),
    },
    sleep: async () => undefined,
    log: () => undefined,
  })

  await shared.write(cur => ({ ...cur, views: { ...cur.views, [ours.ref]: ours } }))

  expect(Object.keys(stored.views).sort()).toEqual(['acme/app#7', 'acme/greet#12'])
})

const sharedRefs = () => Object.keys(JSON.parse(w.stored.get('gh:shared') ?? '{"views":{}}').views).sort()

test('on Claude Code before 2.1.333, whose store keeps no versions, a PR fetch still shares its PR views', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  world($, on, [])
  w.engineVersion = '2.1.332'
  w.ghAnswers.push({ match: isPr12View, stdout: PR_12_VIEW }, NO_THREADS)

  await $.session.start({ cwd: '/tmp/project', surface: 'terminal', isInteractive: true })
  await linkPr12($)
  await clock.settle()

  expect(sharedRefs()).toEqual(['acme/greet#12'])
})
