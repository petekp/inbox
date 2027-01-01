import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { typedAt } from '../core/domain/presence'
import { press, wakeAfterSettle } from '../core/runtime/host-press'
import { givePressedBefore } from '../core/runtime/pressed-before-typed'
import { checkRowId, prMarkId, threadRowId } from '../core/view/pr-rows'
import type { PrPress } from '../core/view/pr-press'
import { applyPrPress } from '../core/view/pr-tab'
import { NO_HOLDS, SETTLED_MS } from '../core/view/timing'
import type { PrThread, PrView, Session } from '../types'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import { blockedPrHost } from './session-pr-helpers'

const waiting = (id: string): PrThread => ({
  id,
  author: 'sam',
  reply: null,
  isWaiting: true,
  isOutdated: false,
  isLinesChanged: false,
  path: `${id}.ts`,
  line: 1,
  body: `Please rename ${id}.`,
  url: `https://github.com/acme/app/pull/12#${id}`,
  at: 1,
})

const READY: PrView = {
  ...BLOCKED_PR,
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  headSha: 'a1b2c3',
  checks: [{ name: 'test', bucket: 'pass', url: null }],
}
const FAILING: PrView = { ...READY, checks: [{ name: 'test', bucket: 'fail', url: null }] }
const COMMENTED: PrView = { ...READY, threads: [waiting('t1'), waiting('t2'), waiting('t3')] }

const MERGE: PrPress = { action: 'pr-merge', ref: FIX_REF }
const ADDRESS_ALL: PrPress = { action: 'pr-address-all', ref: FIX_REF }
const ADDRESS: PrPress = { action: 'thread-address', ref: FIX_REF, thread: 't1' }
const DISCUSS: PrPress = { action: 'thread-discuss', ref: FIX_REF, thread: 't1' }
const FIX: PrPress = { action: 'check-fix', ref: FIX_REF, check: 'test' }
const FIX_ALL: PrPress = { action: 'pr-fix-all', ref: FIX_REF }
const CONFLICTS: PrPress = { action: 'pr-conflicts', ref: FIX_REF }

const MARK = prMarkId(FIX_REF)
const THREADS = ['t1', 't2', 't3'].map(id => threadRowId(FIX_REF, id))
const THREAD = threadRowId(FIX_REF, 't1')
const CHECK = checkRowId(FIX_REF, 'test')

const withHeld = (s: Session, p: PrPress, now: number): Session => {
  const r = applyPrPress(s.ledger, s.prViews, s.lastActions, p, { now, turnsStarted: 0, holdMs: SETTLED_MS })
  if ('stale' in r) throw new Error(`${p.action} is stale`)
  const sends = r.effects.flatMap(e => (e.kind === 'send' ? [e.text] : []))
  const holds = Object.values(r.lasts).flatMap(l => (l.delivery?.state === 'held' ? [l.delivery.message] : []))
  const [message] = [...sends, ...holds]
  if (message === undefined) throw new Error(`${p.action} sends nothing`)
  const delivery = { state: 'held' as const, message, until: now, by: null }
  const held = Object.entries(r.lasts).map(([id, last]) => [id, { ...last, delivery }])

  return { ...s, lastActions: { ...s.lastActions, ...Object.fromEntries(held) } }
}

async function heldOn(start: PrView, p: PrPress, later: Partial<PrView> | 'unread' = {}) {
  const made = await blockedPrHost(
    (pr, at) => (later === 'unread' ? { ...pr, error: 'gh timed out' } : { ...pr, ...later, fetchedAt: at }),
    start,
  )
  const { host } = made
  const hold = async (press: PrPress) => {
    const now = await host.now()
    await host.update(s => withHeld(s, press, now))
  }
  await hold(p)
  const deliveryOf = async (id: string) => (await host.read()).lastActions[id]?.delivery
  const reasonOf = async (id: string) => {
    const delivery = await deliveryOf(id)

    return delivery?.state === 'failed' ? delivery.reason : null
  }

  return { ...made, hold, deliveryOf, reasonOf }
}

test('a second press on a PR row whose message is held sends that message first', async () => {
  const { host, delivered } = await heldOn(COMMENTED, ADDRESS)
  await press(host, DISCUSS, false, NO_HOLDS)

  expect(delivered.map(text => text.split(' ')[0])).toEqual(['Address', "Let's"])
})

test('Address all sends the message held on one of its comments first', async () => {
  const { host, delivered } = await heldOn(COMMENTED, DISCUSS)
  await press(host, ADDRESS_ALL, false, NO_HOLDS)

  expect(delivered.map(text => text.split(' ').slice(0, 3).join(' '))).toEqual([
    "Let's talk through",
    'Address these 3',
  ])
})

test('a second press sends nothing when the message it would replace could not go, and says why', async () => {
  const { host, delivered, reasonOf } = await heldOn(COMMENTED, ADDRESS, 'unread')
  const outcome = await press(host, DISCUSS, false, NO_HOLDS)

  expect(delivered).toEqual([])
  expect(outcome.error).toBe('Not sent: PR #12 could not be read: gh timed out.')
  expect(await reasonOf(THREAD)).toBe('PR #12 could not be read: gh timed out.')
})

test('Dismiss on a PR takes back the Merge held on it', async () => {
  const { host, delivered } = await heldOn(READY, MERGE)
  await host.update(s => ({ ...s, prViews: { ...s.prViews, branchRef: null } }))
  const outcome = await press(host, { action: 'pr-dismiss', ref: FIX_REF }, false, NO_HOLDS)
  await wakeAfterSettle(host)

  expect(outcome.error).toBeNull()
  expect((await host.read()).lastActions[MARK]?.action).toBe('pr-dismiss')
  expect(delivered).toEqual([])
})

test('Dismiss on a PR takes back the Address all held on it and on its comments', async () => {
  const { host, delivered, reasonOf } = await heldOn(COMMENTED, ADDRESS_ALL)
  await host.update(s => ({ ...s, prViews: { ...s.prViews, branchRef: null } }))
  await press(host, { action: 'pr-dismiss', ref: FIX_REF }, false, NO_HOLDS)
  await wakeAfterSettle(host)

  expect(delivered).toEqual([])
  expect(await reasonOf(THREAD)).toBe('PR #12 is no longer tracked in this session.')
})

for (const row of [THREAD, MARK])
  test(`Cancel on ${row === MARK ? 'the PR' : 'one comment'} takes back the whole Address all`, async () => {
    const { host, delivered } = await heldOn(COMMENTED, ADDRESS_ALL)
    await press(host, { action: 'undo', id: row }, false, NO_HOLDS)
    const typed = typedAt('go on', (await host.now()) + 1)
    const given = await givePressedBefore(CLAUDE_CODE, host, 'go on', typed)
    await wakeAfterSettle(host)

    expect(given).toBeNull()
    expect(delivered).toEqual([])
    const { lastActions } = await host.read()
    expect([MARK, ...THREADS].filter(id => lastActions[id])).toEqual([])
  })

test('Address all goes with the next typed message after its Dismiss is undone', async () => {
  const { host, deliveryOf } = await heldOn(COMMENTED, ADDRESS_ALL)
  await host.update(s => ({ ...s, prViews: { ...s.prViews, branchRef: null } }))
  await press(host, { action: 'pr-dismiss', ref: FIX_REF }, false, NO_HOLDS)
  const typing = async (text: string) =>
    givePressedBefore(CLAUDE_CODE, host, text, typedAt(text, (await host.now()) + 1))

  expect(await typing('wait')).toBeNull()
  await press(host, { action: 'pr-undo', ref: FIX_REF }, false, NO_HOLDS)
  expect((await typing('go on'))?.note).toContain('Address these 3 review comments')
  expect(await Promise.all([MARK, ...THREADS].map(async id => (await deliveryOf(id))?.state))).toEqual(
    [MARK, ...THREADS].map(() => 'queued'),
  )
})

test('a press made while the PR is read keeps its own hold', async () => {
  const { host, delivered, hold, deliveryOf } = await heldOn(COMMENTED, ADDRESS)
  const refreshPrs = async () => {
    await host.refreshPrs()
    await hold(DISCUSS)
  }
  await givePressedBefore(CLAUDE_CODE, { ...host, refreshPrs }, 'go on', typedAt('go on', (await host.now()) + 1))

  expect(delivered).toEqual([])
  expect(await deliveryOf(THREAD)).toMatchObject({ state: 'held', message: expect.stringContaining("Let's talk") })
})

test('opening a comment leaves the message held on its row', async () => {
  const { host, delivered, deliveryOf } = await heldOn(COMMENTED, ADDRESS)
  await press(host, { action: 'thread-open', ref: FIX_REF, thread: 't1' }, false, NO_HOLDS)

  expect(delivered).toEqual([])
  expect((await deliveryOf(THREAD))?.state).toBe('held')
})

test('Address all goes to the agent once, on the PR and every comment it covers', async () => {
  const { host, delivered, deliveryOf } = await heldOn(COMMENTED, ADDRESS_ALL)
  await wakeAfterSettle(host)

  expect(delivered.length).toBe(1)
  const { sent, lastActions } = await host.read()
  expect(sent.map(x => [x.row, x.held?.map(h => h.row)])).toEqual([[MARK, [MARK, ...THREADS]]])
  const ids = [MARK, ...THREADS].map(id => {
    const delivery = lastActions[id]?.delivery

    return delivery && 'id' in delivery ? delivery.id : null
  })
  expect(new Set(ids).size).toBe(1)
  expect((await deliveryOf(MARK))?.state).toBe('queued')
})

test('Address all goes beside a typed message once, with one line for the one press', async () => {
  const { host } = await heldOn(COMMENTED, ADDRESS_ALL)
  const typedLater = (await host.now()) + 100
  const given = await givePressedBefore(CLAUDE_CODE, host, 'go on', typedAt('go on', typedLater + 1), {
    typedBefore: typedLater,
  })

  expect(given?.note.match(/Address these 3 review comments/g)?.length).toBe(1)
  expect(given?.note).toContain('The user pressed this before')
})

test('a press on one comment sends the whole Address all it belongs to, once', async () => {
  const { host, delivered, deliveryOf } = await heldOn(COMMENTED, ADDRESS_ALL)
  await press(host, DISCUSS, false, NO_HOLDS)

  expect(delivered.map(text => text.split(' ').slice(0, 3).join(' '))).toEqual([
    'Address these 3',
    "Let's talk through",
  ])
  expect(await Promise.all([MARK, ...THREADS.slice(1)].map(async id => (await deliveryOf(id))?.state))).toEqual([
    'queued',
    'queued',
    'queued',
  ])
})

const resolved = COMMENTED.threads.map(t => ({ ...t, isWaiting: false }))

for (const c of [
  {
    name: 'Merge after a push',
    start: READY,
    press: MERGE,
    later: { headSha: 'd4e5f6' },
    row: MARK,
    why: 'PR #12 has new commits since you pressed.',
  },
  {
    name: 'Merge after a check failed',
    start: READY,
    press: MERGE,
    later: { checks: FAILING.checks },
    row: MARK,
    why: 'PR #12 now reads "Blocked: 1 failing check".',
  },
  {
    name: 'Resolve conflicts once none are left',
    start: { ...READY, mergeable: 'CONFLICTING' },
    press: CONFLICTS,
    later: { mergeable: 'MERGEABLE' },
    row: MARK,
    why: 'PR #12 no longer has conflicts.',
  },
  {
    name: 'Resolve conflicts while GitHub works them out',
    start: { ...READY, mergeable: 'CONFLICTING' },
    press: CONFLICTS,
    later: { mergeable: 'UNKNOWN' },
    row: MARK,
    why: 'GitHub is still checking PR #12 for conflicts.',
  },
  {
    name: 'Merge when the comments could not be read',
    start: READY,
    press: MERGE,
    later: { error: 'its comments could not be read' },
    row: MARK,
    why: 'PR #12 could not be read: its comments could not be read.',
  },
  {
    name: 'Fix while the check runs again',
    start: FAILING,
    press: FIX,
    later: { checks: [{ name: 'test', bucket: 'pending', url: null }] },
    row: CHECK,
    why: 'This check is running again on PR #12.',
  },
  {
    name: 'Fix once the check passes',
    start: FAILING,
    press: FIX,
    later: { checks: READY.checks },
    row: CHECK,
    why: 'This check no longer fails on PR #12.',
  },
  {
    name: 'Address once its comment is settled',
    start: COMMENTED,
    press: ADDRESS,
    later: { threads: resolved },
    row: THREAD,
    why: 'The comment on PR #12 no longer waits for you.',
  },
  {
    name: 'Address all once its comments are settled',
    start: COMMENTED,
    press: ADDRESS_ALL,
    later: { threads: resolved },
    row: MARK,
    why: 'The comments on PR #12 no longer wait for you.',
  },
  {
    name: 'Fix all while GitHub works the conflicts out',
    start: { ...FAILING, mergeable: 'CONFLICTING' },
    press: FIX_ALL,
    later: { mergeable: 'UNKNOWN', checks: [{ name: 'test', bucket: 'pending', url: null }] },
    row: MARK,
    why: 'GitHub is still checking PR #12 for conflicts.',
  },
  {
    name: 'Fix all while the failed check runs again',
    start: { ...FAILING, mergeable: 'CONFLICTING' },
    press: FIX_ALL,
    later: { mergeable: 'MERGEABLE', checks: [{ name: 'test', bucket: 'pending', url: null }] },
    row: MARK,
    why: 'The failed checks are running again on PR #12.',
  },
] satisfies { name: string; start: PrView; press: PrPress; later: Partial<PrView>; row: string; why: string }[]) {
  test(`${c.name} is not sent, and its row says why`, async () => {
    const { host, delivered, reasonOf } = await heldOn(c.start, c.press, c.later)
    await wakeAfterSettle(host)

    expect(delivered).toEqual([])
    expect(await reasonOf(c.row)).toBe(c.why)
  })

  test(`${c.name} does not go beside a typed message`, async () => {
    const { host, reasonOf } = await heldOn(c.start, c.press, c.later)
    const typed = typedAt('go on', (await host.now()) + 1)

    expect(await givePressedBefore(CLAUDE_CODE, host, 'go on', typed)).toBeNull()
    expect(await reasonOf(c.row)).toBe(c.why)
  })
}

test('Address all still goes while one of its comments waits', async () => {
  const [first, ...rest] = resolved
  if (!first) throw new Error('no comment')
  const { host, delivered } = await heldOn(COMMENTED, ADDRESS_ALL, {
    threads: [{ ...first, isWaiting: true }, ...rest],
  })
  await wakeAfterSettle(host)

  expect(delivered.length).toBe(1)
})

test('a held Merge is not sent when the PR cannot be read', async () => {
  const { host, delivered, reasonOf } = await heldOn(READY, MERGE, 'unread')
  await wakeAfterSettle(host)

  expect(delivered).toEqual([])
  expect(await reasonOf(MARK)).toBe('PR #12 could not be read: gh timed out.')
})

test('a comment to discuss goes without a read of the PR', async () => {
  const { host, delivered } = await heldOn(COMMENTED, DISCUSS, 'unread')
  await wakeAfterSettle(host)

  expect(delivered.length).toBe(1)
})

test('a refused Merge does not hold back another PR press held with it', async () => {
  const { host, delivered, hold, reasonOf } = await heldOn({ ...COMMENTED, threads: [] }, MERGE, {
    headSha: 'd4e5f6',
    threads: COMMENTED.threads,
  })
  await host.update(s => ({
    ...s,
    prViews: { ...s.prViews, views: { [FIX_REF]: { ...COMMENTED, fetchedAt: 1 } } },
  }))
  await hold(DISCUSS)
  await wakeAfterSettle(host)

  expect(delivered.length).toBe(1)
  expect(await reasonOf(MARK)).toBe('PR #12 has new commits since you pressed.')
})
