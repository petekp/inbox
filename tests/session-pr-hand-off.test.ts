import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { press } from '../core/runtime/host-press'
import { checkKey } from '../core/domain/prs'
import { pressedPrRows, prLineOf } from '../core/view/pr-line'
import { pressRowId } from '../core/view/pr-press'
import type { PrPress } from '../core/view/pr-press'
import { checkActions, prBlockActions, threadActions } from '../core/view/pr-tab'
import { localLast, pendingResult } from '../core/view/pressed'
import { finishedResult, withResult } from '../core/runtime/press-effects'
import { prMarkId, threadSentIn } from '../core/view/pr-rows'
import type { PrSync } from '../core/view/sync-state'
import { withFetchedPrs } from '../core/runtime/fetched-prs'
import { notePrompt, turnEnded } from '../core/runtime/session-turns'
import { NO_HOLDS, PR_READ_WAIT_MS, timedChangeAt } from '../core/view/timing'
import type { LastAction, PrThread, PrView, Session } from '../types'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import { blockedPrHost, pastHold, pressPastHold, readingIn, repliedTo, turnAnswered } from './session-pr-helpers'

const waiting = (id: string): PrThread => ({
  id,
  author: 'sam',
  reply: null,
  isWaiting: true,
  isOutdated: false,
  isLinesChanged: false,
  path: 'a.ts',
  line: 1,
  body: 'Please rename this.',
  url: 'https://github.com/acme/app/pull/12#r1',
  at: 1,
})

const READY: PrView = {
  ...BLOCKED_PR,
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  checks: [{ name: 'test', bucket: 'pass', url: null }],
}

type Kind = {
  name: string
  press: PrPress
  start: PrView
  problemGone: Partial<PrView>
  midTurn?: Partial<PrView>
  open?: PrPress
  working: string
  button: string
  plan: (s: Session, now: number) => { label: string; isOut: boolean } | null
}

const presses = (s: Session, now: number) => ({ lastActions: s.lastActions, turns: s.presence, now })
const blockAction = (action: string) => (s: Session, now: number) => {
  const pr = s.prViews.views[FIX_REF]!
  const found = prBlockActions(pr, () => false, null, presses(s, now), { is: 'fresh' }).actions.find(
    a => a.press.action === action,
  )

  return found ? { label: found.label, isOut: found.isOut } : null
}

const KINDS: Kind[] = [
  {
    name: 'Resolve conflicts',
    press: { action: 'pr-conflicts', ref: FIX_REF },
    start: BLOCKED_PR,
    problemGone: { mergeable: 'MERGEABLE' },
    working: 'Resolving conflicts…',
    button: 'Resolve conflicts',
    plan: blockAction('pr-conflicts'),
  },
  {
    name: 'Merge',
    press: { action: 'pr-merge', ref: FIX_REF },
    start: READY,
    problemGone: { state: 'MERGED' },
    midTurn: { mergeable: 'CONFLICTING' },
    working: 'Merging…',
    button: 'Merge',
    plan: blockAction('pr-merge'),
  },
  {
    name: 'Address all',
    press: { action: 'pr-address-all', ref: FIX_REF },
    start: { ...READY, threads: [waiting('t1'), waiting('t2')] },
    problemGone: { threads: [] },
    working: 'Addressing…',
    button: 'Address all 2 threads',
    plan: blockAction('pr-address-all'),
  },
  {
    name: 'Address',
    press: { action: 'thread-address', ref: FIX_REF, thread: 't1' },
    open: { action: 'thread-open', ref: FIX_REF, thread: 't1' },
    start: { ...READY, threads: [waiting('t1')] },
    problemGone: { threads: [] },
    working: 'Addressing…',
    button: 'Address',
    plan: (s, now) => {
      const pr = s.prViews.views[FIX_REF]!
      const thread = pr.threads.find(t => t.id === 't1')
      const found =
        thread && threadActions(pr, thread, presses(s, now)).actions.find(a => a.press.action === 'thread-address')

      return found ? { label: found.label, isOut: found.isOut } : null
    },
  },
  {
    name: 'Fix',
    press: { action: 'check-fix', ref: FIX_REF, check: checkKey({ name: 'test' }) },
    open: { action: 'log', ref: FIX_REF, check: checkKey({ name: 'test' }) },
    start: { ...READY, checks: [{ name: 'test', bucket: 'fail', url: null }] },
    problemGone: { checks: [] },
    working: 'Fixing…',
    button: 'Fix',
    plan: (s, now) => {
      const pr = s.prViews.views[FIX_REF]!
      const check = pr.checks[0]
      const found = check && checkActions(pr, check, presses(s, now)).actions.find(a => a.press.action === 'check-fix')

      return found ? { label: found.label, isOut: found.isOut } : null
    },
  },
]

const fetchedAfter = (change: Partial<PrView>, after: number) => async (s: Session) =>
  withFetchedPrs(s, { [FIX_REF]: { ...s.prViews.views[FIX_REF]!, ...change, fetchedAt: after } }, null, false, after)

for (const kind of KINDS) {
  test(`${kind.name} reads ${kind.working} until the reply, then offers again only once a fetch has read the PR after it`, async () => {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...kind.start, fetchedAt: 1 })
    const plan = async () => kind.plan(await t.host.read(), await t.host.now())
    expect(await plan()).toEqual({ label: kind.button, isOut: false })

    await pressPastHold(t.host, kind.press)
    expect(await plan()).toEqual({ label: kind.button, isOut: true })
    const sent = t.delivered.length

    await t.host.update(async s => repliedTo(s, t.delivered[0]!, await t.host.now()))
    expect(await plan()).toEqual({ label: kind.button, isOut: true })
    await press(t.host, kind.press, false, NO_HOLDS)
    expect(t.delivered.length).toBe(sent)

    await t.host.update(fetchedAfter({}, (await t.host.now()) + 100))
    expect(await plan()).toEqual({ label: `${kind.button} again`, isOut: false })

    await t.host.update(fetchedAfter(kind.problemGone, (await t.host.now()) + 200))
    expect(await plan()).toBeNull()
  })
}

const FAILED: PrView['checks'] = ['build', 'test'].map(name => ({ name, bucket: 'fail', url: null }))
const statusLine = (s: Session, now: number, is: 'fresh' | 'old' = 'fresh') => {
  const pr = s.prViews.views[FIX_REF]
  if (pr === undefined) throw new Error('The session has no view of the PR')
  const sync: PrSync = is === 'fresh' ? { is } : { is: 'stale', since: null, why: 'old' }

  return prLineOf(pr, {
    sync,
    isSent: threadSentIn(s.lastActions),
    presses: presses(s, now),
    pressedRows: pressedPrRows(s.lastActions),
  }).line
}

for (const kind of KINDS) {
  test(`${kind.name} stays out beside an open on its row, and sends nothing when pressed again`, async () => {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...kind.start, fetchedAt: 1 })
    const open = kind.open ?? { action: 'pr-open', ref: FIX_REF }
    await press(t.host, kind.press, false, NO_HOLDS)
    await press(t.host, open, false, NO_HOLDS)
    const opened = await t.host.read()
    const now = await t.host.now()
    const rowId = pressRowId(kind.press)
    const last = opened.lastActions[rowId]
    if (last?.result?.action !== open.action) throw new Error('The open is not on the row')
    const opening: LastAction = { ...last, result: { ...last.result, state: 'pending' } }

    for (const s of [opened, { ...opened, lastActions: { ...opened.lastActions, [rowId]: opening } }])
      expect(kind.plan(s, now)).toEqual({ label: kind.button, isOut: true })
    const sent = t.delivered.length
    await press(t.host, kind.press, false, NO_HOLDS)
    expect(t.delivered.length).toBe(sent)
  })

  test(`${kind.name} pressed on the Status page reads ${kind.working} there until the reply, whatever a read shows meanwhile`, async () => {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...kind.start, fetchedAt: 1 })
    await pressPastHold(t.host, kind.press)
    await press(t.host, kind.open ?? { action: 'pr-open', ref: FIX_REF }, false, NO_HOLDS)

    const now = await t.host.now()
    const pressed = await t.host.read()
    const changed = await fetchedAfter(kind.midTurn ?? kind.problemGone, now)(pressed)
    for (const [s, is] of [
      [pressed, 'fresh'],
      [pressed, 'old'],
      [changed, 'fresh'],
    ] as const)
      expect(statusLine(s, now, is).key).toMatchObject({ press: kind.press, label: kind.working, isOut: true })
  })
}

const BLOCK_PR = {
  ...BLOCKED_PR,
  threads: [waiting('t1'), waiting('t2')],
  checks: [{ name: 'test', bucket: 'fail' as const, url: null }],
}
const PAIRS: { first: PrPress; then: PrPress; labels: [string, string] }[] = [
  {
    first: { action: 'thread-address', ref: FIX_REF, thread: 't1' },
    then: { action: 'thread-draft', ref: FIX_REF, thread: 't1' },
    labels: ['Address', 'Draft reply'],
  },
  {
    first: { action: 'pr-conflicts', ref: FIX_REF },
    then: { action: 'pr-address-all', ref: FIX_REF },
    labels: ['Resolve conflicts', 'Address all 2 threads'],
  },
]

for (const { first, then, labels } of PAIRS)
  test(`${labels[0]} then ${labels[1]} on one row leaves both out until each one's turn ends, and sends each once`, async () => {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...BLOCK_PR, fetchedAt: 1 })
    const drawn = async () => {
      const s = await t.host.read()
      const pr = s.prViews.views[FIX_REF]
      const thread = pr?.threads[0]
      if (!pr || !thread) throw new Error('The PR has no thread')
      const now = presses(s, await t.host.now())
      const actions = [
        ...threadActions(pr, thread, now).actions,
        ...prBlockActions(pr, () => false, null, now, { is: 'fresh' }).actions,
      ]

      return [first, then].map(p => {
        const found = actions.find(a => a.press.action === p.action)
        return found && [found.label, found.isOut]
      })
    }
    await press(t.host, first, false, NO_HOLDS)
    await press(t.host, then, false, NO_HOLDS)
    expect(await drawn()).toEqual([
      [labels[0], true],
      [labels[1], true],
    ])
    await press(t.host, first, false, NO_HOLDS)
    expect(t.delivered).toHaveLength(2)
    const [firstSent = '', thenSent = ''] = t.delivered

    await t.host.update(async s => repliedTo(s, firstSent, await t.host.now()))
    await t.host.update(fetchedAfter({}, (await t.host.now()) + 100))
    expect(await drawn()).toEqual([
      [`${labels[0]} again`, false],
      [labels[1], true],
    ])

    await t.host.update(async s => readingIn(s, thenSent, (await t.host.now()) + 150))
    await t.host.update(fetchedAfter({}, (await t.host.now()) + 160))
    expect(await drawn()).toEqual([
      [`${labels[0]} again`, false],
      [labels[1], true],
    ])

    await t.host.update(async s => turnAnswered(s, (await t.host.now()) + 200))
    await t.host.update(fetchedAfter({}, (await t.host.now()) + 300))
    expect(await drawn()).toEqual([
      [`${labels[0]} again`, false],
      [`${labels[1]} again`, false],
    ])
  })

test('Re-run then Open log leaves Re-run out until the re-run has started or failed', async () => {
  const check = { name: 'test', bucket: 'cancelled' as const, url: 'https://github.com/acme/app/actions/runs/77/job/9' }
  const key = checkKey(check)
  const t = await blockedPrHost(pr => pr, { ...READY, checks: [check], fetchedAt: 1 })
  const rerun: PrPress = { action: 'check-rerun', ref: FIX_REF, check: key }
  const rowId = pressRowId(rerun)
  const at = await t.host.now()
  const pending = pendingResult([{ kind: 'rerun', repo: 'acme/app', run: '77', name: 'CI' }], at, 'rerun')
  const running = localLast(undefined, { action: 'check-rerun', text: 'Re-run' }, pending)
  await t.host.update(s => ({ ...s, lastActions: { [rowId]: running } }))
  await press(t.host, { action: 'log', ref: FIX_REF, check: key }, false, NO_HOLDS)

  const isRerunOut = (s: Session, now: number) => {
    const pr = s.prViews.views[FIX_REF]
    if (!pr) throw new Error('The session has no view of the PR')
    return checkActions(pr, check, presses(s, now)).actions.find(a => a.press.action === 'check-rerun')?.isOut
  }
  const now = await t.host.now()
  const opened = await t.host.read()
  expect(opened.lastActions[rowId]?.result?.action).toBe('log')
  expect(isRerunOut(opened, now)).toBe(true)
  for (const error of [null, 'gh failed']) {
    const finished = finishedResult(running.result ?? pending, [error], now)
    const lastActions = withResult(opened.lastActions, rowId, at, finished)
    expect(isRerunOut({ ...opened, lastActions }, now)).toBe(false)
  }
})

test('the Status page says a Fix or a Merge was not sent, and offers that press again', async () => {
  const fix: PrPress = { action: 'check-fix', ref: FIX_REF, check: checkKey({ name: 'build' }) }
  const merge: PrPress = { action: 'pr-merge', ref: FIX_REF }
  const cases = [
    { pressed: fix, start: { ...READY, checks: FAILED } },
    { pressed: merge, start: READY },
  ]
  for (const { pressed, start } of cases) {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...start, fetchedAt: 1 })
    await press(t.host, pressed, false, NO_HOLDS)
    const s = await t.host.read()
    const rowId = pressRowId(pressed)
    const last = s.lastActions[rowId]
    if (last === undefined) throw new Error('The press saved nothing')
    const failed: LastAction = { ...last, delivery: { state: 'failed', reason: 'the chat is closed' } }
    const line = statusLine({ ...s, lastActions: { [rowId]: failed } }, await t.host.now(), 'old')

    expect(line.state).toMatchObject({ tone: 'error', text: expect.stringContaining('the chat is closed') })
    expect(line.key).toMatchObject({ press: pressed })
    expect(line.key?.isOut).toBeUndefined()
  }
})

test('a hand-off whose turn ended with no answer stops reading as working, and its button waits for a fetch', async () => {
  const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...BLOCKED_PR, fetchedAt: 1 })
  await press(t.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  expect(await t.shownOn(prMarkId(FIX_REF))).toBe('Resolving conflicts…')

  await t.host.update(async s =>
    turnEnded(notePrompt(CLAUDE_CODE, s, t.delivered[0]!, false, null).state, await t.host.now()),
  )
  expect(await t.shownOn(prMarkId(FIX_REF))).toBe('✓ Asked to resolve conflicts')

  await t.host.update(fetchedAfter({}, (await t.host.now()) + 100))
  const s = await t.host.read()
  const conflicts = prBlockActions(s.prViews.views[FIX_REF]!, () => false, null, presses(s, await t.host.now()), {
    is: 'fresh',
  }).actions
  expect(conflicts.find(a => a.press.action === 'pr-conflicts')?.label).toBe('Resolve conflicts again')
})

test('a hand-off button waits for a fetch only until PR_READ_WAIT_MS after the reply, for a host that fetches none', async () => {
  const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...BLOCKED_PR, fetchedAt: 1 })
  await press(t.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  await t.host.update(async s => repliedTo(s, t.delivered[0]!, await t.host.now()))

  const s = await t.host.read()
  const at = s.lastActions[prMarkId(FIX_REF)]!.repliedAt!
  const conflicts = (now: number) =>
    prBlockActions(s.prViews.views[FIX_REF]!, () => false, null, presses(s, now), { is: 'fresh' }).actions.find(
      a => a.press.action === 'pr-conflicts',
    )
  expect(conflicts(at + PR_READ_WAIT_MS - 1)?.isOut).toBe(true)
  expect(conflicts(at + PR_READ_WAIT_MS)).toMatchObject({ isOut: false, label: 'Resolve conflicts again' })
})

for (const kind of KINDS.filter(k => ['Merge', 'Address all', 'Address'].includes(k.name))) {
  test(`${kind.name} pressed after the wait reads the PR first, and sends nothing once the problem is gone`, async () => {
    let change: Partial<PrView> = {}
    const t = await blockedPrHost((pr, at) => ({ ...pr, ...change, fetchedAt: at }), { ...kind.start, fetchedAt: 1 })
    await pressPastHold(t.host, kind.press)
    change = kind.problemGone
    await t.host.update(async s => repliedTo(s, t.delivered[0]!, await t.host.now()))
    const clock = t.host.now
    t.host.now = async () => (await clock()) + PR_READ_WAIT_MS

    await press(t.host, kind.press, false, NO_HOLDS)
    expect(t.delivered.length).toBe(1)
  })
}

const MERGE: PrPress = { action: 'pr-merge', ref: FIX_REF }
const DRAWN_HEAD = [{ kind: 'pr-head-sha' as const, ref: FIX_REF, sha: 'a1' }]

test('Merge pressed on a head the PR has moved past reads the PR, then sends and saves nothing and says why', async () => {
  const t = await blockedPrHost((pr, at) => ({ ...pr, headSha: 'b2', fetchedAt: at }), {
    ...READY,
    headSha: 'a1',
    fetchedAt: 1,
  })
  const outcome = await press(t.host, MERGE, false, NO_HOLDS, undefined, DRAWN_HEAD)

  expect(outcome.error).toBe('PR #12 has new commits since you pressed. Nothing was sent.')
  expect(t.delivered).toEqual([])
  expect((await t.host.read()).lastActions[prMarkId(FIX_REF)]).toBeUndefined()
})

test('Merge pressed on the head the PR still has, or with no head drawn, sends a merge of only that head', async () => {
  for (const when of [DRAWN_HEAD, []]) {
    const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...READY, headSha: 'a1', fetchedAt: 1 })
    const outcome = await press(t.host, MERGE, false, NO_HOLDS, undefined, when)
    await pastHold(t.host)
    expect([outcome.error, t.delivered.length]).toEqual([null, 1])
    expect(t.delivered[0]).toContain('`--match-head-commit a1`')
  }
})

test('a turn that ends with no time stamps a hand-off at the host clock, never before its press', async () => {
  const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...BLOCKED_PR, fetchedAt: 1 })
  await press(t.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  const clock = (await t.host.now()) + 5_000
  await t.host.update(async s => turnEnded(notePrompt(CLAUDE_CODE, s, t.delivered[0]!, false, null).state, null, clock))

  const last = (await t.host.read()).lastActions[prMarkId(FIX_REF)]!
  expect(last.repliedAt).toBe(clock)
})

test('a hand-off button ending its wait for a fetch is a time a look redraws at', async () => {
  const t = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), { ...BLOCKED_PR, fetchedAt: 1 })
  await press(t.host, { action: 'pr-conflicts', ref: FIX_REF }, false, NO_HOLDS)
  expect(timedChangeAt((await t.host.read()).lastActions, await t.host.now())).toBeNull()

  await t.host.update(async s => repliedTo(s, t.delivered[0]!, await t.host.now()))
  const { lastActions } = await t.host.read()
  const at = lastActions[prMarkId(FIX_REF)]!.repliedAt! + PR_READ_WAIT_MS
  expect(timedChangeAt(lastActions, at - 1)).toBe(at)
  expect(timedChangeAt(lastActions, at)).toBeNull()
})
