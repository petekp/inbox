import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { CLAUDE_CODE } from '../core/domain/model-text'
import { MAX_CLOSED } from '../core/domain/ledger-close'
import { emptySession } from '../core/view/session-files'
import { pruned, recorded, withFetchedPrs } from '../core/runtime/session-presses'
import { sessionView } from '../core/view/session-view'
import { applyPrPress } from '../core/view/pr-tab'
import { closedLineView } from '../core/view/closed-line'
import { prMarkId } from '../core/view/pr-rows'
import { drawnPrIds, PR_REOPEN_FAILED_LABEL, PR_REOPENING_LABEL } from '../core/view/pr-closed'
import { closedShown } from '../core/view/closed-fold'
import { NO_HOLDS } from '../core/view/timing'
import { TOOL_FIELDS } from '../core/domain/tool-schemas'
import type { LastAction, PrView, Session } from '../types'
import { BLOCKED_PR } from './session-helpers'

const ref = (n: number) => `acme/app#${n}`

const prOf = (n: number, state = 'OPEN'): PrView => ({
  ...BLOCKED_PR,
  ref: ref(n),
  number: n,
  title: `Work ${n}`,
  url: `https://github.com/acme/app/pull/${n}`,
  state,
  mergeable: 'MERGEABLE',
  checks: [],
})

const linked = (numbers: number[]): Session => {
  const base = emptySession()

  return {
    ...base,
    ledger: { ...base.ledger, prs: numbers.map(ref) },
    prViews: { ...base.prViews, views: Object.fromEntries(numbers.map(n => [ref(n), prOf(n)])) },
  }
}

const pressed = (s: Session, p: Parameters<typeof applyPrPress>[3], at: number) => {
  const r = applyPrPress(s.ledger, s.prViews, s.lastActions, p, { now: at, turnsStarted: 0 })
  if ('stale' in r) return null
  const lastActions = Object.fromEntries(
    Object.entries({ ...s.lastActions, ...r.lasts }).filter(([id]) => !r.drop.includes(id)),
  )

  return { state: { ...s, ledger: r.ledger, lastActions }, effects: r.effects }
}

const dismiss = (s: Session, n: number, at: number) => {
  const r = pressed(s, { action: 'pr-dismiss', ref: ref(n) }, at)
  if (!r) throw new Error(`Dismiss on #${n} was stale`)
  return r.state
}

const MINUTE = 60_000
const closedLines = (s: Session, at: number) =>
  closedShown(
    sessionView(s, at, 1000, NO_HOLDS).prs.closed,
    drawnPrIds(sessionView(s, at, 1000, NO_HOLDS).prs.drawn),
    Infinity,
  ).map(d => closedLineView(d))
const drawn = (s: Session, at: number) => sessionView(s, at, 1000, NO_HOLDS).prs.drawn.map(d => d.pr.number)

test('the PRs tab lists dismissed, merged and closed PRs newest first under their titles, offers Reopen on a dismissed one only, and names a PR by number when its Dismiss kept no title', () => {
  const at = 1_000_000
  const s = linked([1, 2, 3, 4])
  const merged = withFetchedPrs(dismiss(s, 1, at), { [ref(2)]: prOf(2, 'MERGED') }, null, false, at + 1)
  const closed = withFetchedPrs(merged, { [ref(3)]: prOf(3, 'CLOSED') }, null, false, at + 2)
  const untitled: LastAction = { kind: 'mark', action: 'pr-dismiss', text: 'Dismissed', at: at - 1, turnsStarted: 0 }
  const old = { ...closed, lastActions: { ...closed.lastActions, [prMarkId(ref(9))]: untitled } }
  const later = pruned(old, at + 2 * MINUTE)

  expect(later.prViews.views[ref(1)]).toBeUndefined()
  expect(
    closedLines(later, at + 2 * MINUTE).map(l => [l.title, l.outcome, l.mark.text, l.action?.label ?? null]),
  ).toEqual([
    ['#3 Work 3', 'Closed', '✗', null],
    ['#2 Work 2', 'Merged', '✓', null],
    ['#1 Work 1', 'Dismissed', '✕', 'Reopen'],
    ['#9', 'Dismissed', '✕', 'Reopen'],
  ])
  expect(drawn(later, at + 2 * MINUTE)).toEqual([4])
})

test('the PRs tab’s Closed list keeps the newest merged and closed PRs and every dismissed one, and leaves out a PR the tab still draws', () => {
  const at = 1_000_000
  const numbers = Array.from({ length: MAX_CLOSED + 2 }, (_, n) => n + 1)
  const s = linked([...numbers, 50])
  const dismissedFirst = dismiss(s, 50, at)
  const merged = numbers.reduce(
    (x, n) => withFetchedPrs(x, { [ref(n)]: prOf(n, 'MERGED') }, null, false, at + n),
    dismissedFirst,
  )
  const titles = closedLines(merged, at + MINUTE).map(l => l.title)

  expect(titles).toHaveLength(MAX_CLOSED + 1)
  expect(titles[0]).toBe(`#${MAX_CLOSED + 2} Work ${MAX_CLOSED + 2}`)
  expect(titles.at(-1)).toBe('#50 Work 50')
  expect(titles).not.toContain('#1 Work 1')

  const shownSince = at - 1
  const view = sessionView(merged, at + 2, 60_000, { ...NO_HOLDS, shownSince }).prs
  expect(view.drawn.some(d => d.pr.number === 50)).toBe(true)
  expect(closedShown(view.closed, drawnPrIds(view.drawn), Infinity).map(d => d.ref)).not.toContain(ref(50))
})

test('Reopen after the PR’s view is gone links it, reads it back while its line keeps its place and reads Reopening…, keeps the line with the reason and Reopen when the read fails or does not return the PR, and a PR merged since its Dismiss stays on the tab once read back', () => {
  const at = 1_000_000

  const gone = pruned(dismiss(linked([2, 3]), 2, at), at + 2 * MINUTE)
  expect(gone.ledger.prs).toEqual([ref(3)])
  expect(gone.prViews.views[ref(2)]).toBeUndefined()
  const r = pressed(gone, { action: 'pr-undo', ref: ref(2) }, at + 3 * MINUTE)
  if (!r) throw new Error('Reopen was stale')
  expect(r.state.ledger.prs).toEqual([ref(3), ref(2)])
  expect(r.effects).toEqual([{ kind: 'refresh-prs', name: 'PR #2' }])
  const [line] = closedLines(r.state, at + 3 * MINUTE)
  expect([line?.title, line?.outcome, line?.mark.isRunning, line?.action, line?.at]).toEqual([
    '#2 Work 2',
    PR_REOPENING_LABEL,
    true,
    null,
    at,
  ])
  expect(pressed(r.state, { action: 'pr-undo', ref: ref(2) }, at + 3 * MINUTE)).toBeNull()

  const last = r.state.lastActions[prMarkId(ref(2))]
  if (!last?.result) throw new Error('Reopen kept no result')
  const failedPart = { kind: 'refresh-prs', name: 'PR #2', isCommand: false, error: 'gh timed out' } as const
  const failed = {
    ...r.state,
    lastActions: {
      ...r.state.lastActions,
      [prMarkId(ref(2))]: { ...last, result: { ...last.result, state: 'failed', parts: [failedPart] } },
    },
  } satisfies Session
  const [failedLine] = closedLines(failed, at + 4 * MINUTE)
  expect([
    failedLine?.title,
    failedLine?.outcome,
    failedLine?.isFailed,
    failedLine?.action?.label,
    failedLine?.at,
  ]).toEqual(['#2 Work 2', `${PR_REOPEN_FAILED_LABEL}: gh timed out`, true, 'Reopen', at])
  const notReturned = {
    ...r.state,
    lastActions: { ...r.state.lastActions, [prMarkId(ref(2))]: { ...last, result: { ...last.result, state: 'done' } } },
  } satisfies Session
  const [notReturnedLine] = closedLines(notReturned, at + 4 * MINUTE)
  expect([
    notReturnedLine?.outcome.startsWith(PR_REOPEN_FAILED_LABEL),
    notReturnedLine?.isFailed,
    notReturnedLine?.action?.label,
  ]).toEqual([true, true, 'Reopen'])
  const retried = pressed(failed, { action: 'pr-undo', ref: ref(2) }, at + 5 * MINUTE)
  expect([retried?.state.ledger.prs, retried?.effects]).toEqual([
    [ref(3), ref(2)],
    [{ kind: 'refresh-prs', name: 'PR #2' }],
  ])
  expect(closedLines(retried?.state ?? failed, at + 5 * MINUTE)[0]?.outcome).toBe(PR_REOPENING_LABEL)

  const read = withFetchedPrs(r.state, { [ref(2)]: prOf(2) }, null, false, at + 3 * MINUTE + 1)
  expect(drawn(read, at + 4 * MINUTE)).toEqual([3, 2])
  expect(closedLines(read, at + 4 * MINUTE)).toEqual([])

  const back = pressed(
    pruned(dismiss(linked([1]), 1, at), at + 2 * MINUTE),
    { action: 'pr-undo', ref: ref(1) },
    at + 3 * MINUTE,
  )
  if (!back) throw new Error('Reopen was stale')
  const mergedSince = withFetchedPrs(
    back.state,
    { [ref(1)]: { ...prOf(1, 'MERGED'), wasSeenOpen: false } },
    null,
    false,
    at + 3 * MINUTE + 1,
  )
  expect(drawn(mergedSince, at + 4 * MINUTE)).toEqual([1])
})

test('Reopen brings back a PR only the agent’s order showed, after that order was cleared', () => {
  const at = 1_000_000
  const s = linked([1])
  const ordered = recorded(
    CLAUDE_CODE,
    { ...s, prViews: { ...s.prViews, views: { ...s.prViews.views, [ref(40)]: prOf(40) } } },
    'order_prs',
    { repo: 'acme/app', numbers: [40, 1], label: 'Merge in this order', why: '#1 waits on #40.' },
    at,
    TOOL_FIELDS,
    null,
  ).state
  const cleared = recorded(CLAUDE_CODE, dismiss(ordered, 40, at), 'order_prs', { numbers: [] }, at, TOOL_FIELDS, null)
  const later = pruned(cleared.state, at + 2 * MINUTE)
  const [line] = closedLines(later, at + 2 * MINUTE)
  expect([line?.title, line?.action?.label]).toEqual(['#40 Work 40', 'Reopen'])

  const r = pressed(later, { action: 'pr-undo', ref: ref(40) }, at + 3 * MINUTE)
  expect(r?.state.ledger.prs).toEqual([ref(1), ref(40)])
})
