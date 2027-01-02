import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { press } from '../core/runtime/host-press'
import { prLineOf, pressedPrRows } from '../core/view/pr-line'
import { prMarkId, threadSentIn } from '../core/view/pr-rows'
import type { PrPress } from '../core/view/pr-press'
import { prBlockActions } from '../core/view/pr-tab'
import type { PrSync } from '../core/view/sync-state'
import { NO_HOLDS, PRESS_GUARD_MS } from '../core/view/timing'
import type { PrView, Session } from '../types'
import { BLOCKED_PR, FIX_REF } from './session-helpers'
import { blockedPrHost, pastHold } from './session-pr-helpers'
import { LOOK, openOn, send } from './ui-controller-helpers'

const READY: PrView = {
  ...BLOCKED_PR,
  mergeable: 'MERGEABLE',
  reviewDecision: 'APPROVED',
  headSha: 'a1b2c3',
  checks: [{ name: 'test', bucket: 'pass', url: null }],
}
const MERGE: PrPress = { action: 'pr-merge', ref: FIX_REF }
const MARK = prMarkId(FIX_REF)
const CANCEL = { action: 'undo' as const, id: MARK }

const drawn = (s: Session, now: number, sync: PrSync = { is: 'fresh' }) => {
  const pr = s.prViews.views[FIX_REF]
  if (!pr) throw new Error('the session has no view of the PR')
  const isSent = threadSentIn(s.lastActions)
  const presses = { lastActions: s.lastActions, turns: s.presence, now }
  const block = prBlockActions(pr, isSent, null, presses, sync).actions
  const { line } = prLineOf(pr, { sync, isSent, presses, pressedRows: pressedPrRows(s.lastActions) })

  return { block: block.map(a => [a.label, a.isOut]), status: [line.state?.text, line.key?.label] }
}

test('a Merge is held with Cancel on the PRs tab and the Status page, and goes once its hold ends', async () => {
  const { host, delivered, shownOn } = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), READY)
  const before = drawn(await host.read(), await host.now())
  expect(before.status[1]).toBe('Merge')
  await press(host, MERGE, false, NO_HOLDS)
  const held = await host.read()
  const pressedAt = held.lastActions[MARK]?.at ?? 0

  expect(delivered).toEqual([])
  expect(await shownOn(MARK)).toBe('Sending: Merge')
  expect(drawn(held, pressedAt).block).toEqual([
    ...before.block.map(([label]) => [label, label === 'Merge']),
    ['Cancel', false],
  ])
  expect(drawn(held, pressedAt).status).toEqual(['Sending: Merge', 'Cancel'])
  expect(drawn(held, pressedAt + host.settleWindowMs).block.map(([label]) => label)).not.toContain('Cancel')

  await pastHold(host)
  expect(delivered.length).toBe(1)
  expect(await shownOn(MARK)).toBe('Merging…')
})

test('Cancel on a held Merge sends nothing and offers Merge again', async () => {
  const { host, delivered } = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), READY)
  const before = drawn(await host.read(), await host.now())
  await press(host, MERGE, false, NO_HOLDS)
  const outcome = await press(host, CANCEL, false, NO_HOLDS)
  await pastHold(host)

  expect([outcome.error, outcome.note]).toEqual([null, null])
  expect(delivered).toEqual([])
  expect(drawn(await host.read(), await host.now())).toEqual(before)
})

test('a Merge whose PR gets a commit before its hold ends sends nothing, and the PR says why', async () => {
  let headSha = 'a1b2c3'
  const { host, delivered, shownOn } = await blockedPrHost((pr, at) => ({ ...pr, headSha, fetchedAt: at }), READY)
  const before = drawn(await host.read(), await host.now())
  await press(host, MERGE, false, NO_HOLDS)
  headSha = 'd4e5f6'
  await pastHold(host)

  expect(delivered).toEqual([])
  expect(await shownOn(MARK)).toBe('Not sent: PR #12 has new commits since you pressed.')
  expect(drawn(await host.read(), await host.now()).block).toEqual(before.block)
})

test('a Merge whose PR cannot be read when its hold ends sends nothing, and the PR still offers Merge', async () => {
  let error: string | null = null
  const { host, delivered, shownOn } = await blockedPrHost((pr, at) => ({ ...pr, error, fetchedAt: at }), READY)
  const before = drawn(await host.read(), await host.now())
  await press(host, MERGE, false, NO_HOLDS)
  error = 'gh timed out'
  await pastHold(host)
  const unread: PrSync = { is: 'stale', since: null, why: 'error' }

  expect(delivered).toEqual([])
  expect(await shownOn(MARK)).toBe('Not sent: PR #12 could not be read: gh timed out.')
  expect(drawn(await host.read(), await host.now(), unread).block).toEqual(before.block)

  await press(host, MERGE, false, NO_HOLDS)
  expect(drawn(await host.read(), await host.now(), unread).block).toEqual([
    ...before.block.map(([label]) => [label, label === 'Merge']),
    ['Cancel', false],
  ])
  error = null
  await pastHold(host)
  expect(delivered.length).toBe(1)
})

test('a Merge that reads Not confirmed can be pressed again, also on an old read of the PR', async () => {
  const { host } = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), READY)
  const offered = drawn(await host.read(), await host.now()).block
  await press(host, MERGE, false, NO_HOLDS)
  await pastHold(host)
  await host.update(s => {
    const last = s.lastActions[MARK]
    if (!last) throw new Error('The Merge left no press')
    const delivery = { state: 'unconfirmed', message: 'Merge', id: 'lost' } as const

    return { ...s, sent: [], lastActions: { ...s.lastActions, [MARK]: { ...last, delivery } } }
  })
  const old: PrSync = { is: 'stale', since: null, why: 'old' }

  expect(drawn(await host.read(), await host.now(), old).block).toEqual(offered)
})

test('the undo key on the PRs tab cancels a held Merge until its hold ends', async () => {
  const { host } = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), READY)
  await press(host, MERGE, false, NO_HOLDS)
  const held = await host.read()
  const pressedAt = held.lastActions[MARK]?.at ?? 0

  const until = pressedAt + host.settleWindowMs
  const shown = openOn(held, pressedAt, 'prs')
  expect(shown.nextWakeAt).toBe(until)
  for (const look of [LOOK, { ...LOOK, undoClock: 'first-read' as const }]) {
    const { ui } = openOn(held, pressedAt, 'prs', look)
    const pressed = send(ui, held, { type: 'undo-key' }, until - 1)
    expect(pressed.commands[0]).toMatchObject({ kind: 'press', press: CANCEL })
    expect(send(ui, held, { type: 'undo-key' }, until).commands).toEqual([])
  }
})

test('a double-click on Merge on the Status page does not press the Cancel that takes its place', async () => {
  const { host } = await blockedPrHost((pr, at) => ({ ...pr, fetchedAt: at }), READY)
  await press(host, MERGE, false, NO_HOLDS)
  const held = await host.read()
  const pressedAt = held.lastActions[MARK]?.at ?? 0
  const { ui } = openOn(held, pressedAt, 'overview')
  const clickAt = (at: number) => send(ui, held, { type: 'press', press: CANCEL, by: 'click' }, at).commands

  expect(clickAt(pressedAt + PRESS_GUARD_MS - 1)).toEqual([])
  expect(clickAt(pressedAt + PRESS_GUARD_MS)[0]).toMatchObject({ kind: 'press', press: CANCEL })
})
