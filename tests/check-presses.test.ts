import { expect } from 'claude-code/testing'
import { test } from './test-with-timeout'

import { withFetchedPrs } from '../core/runtime/fetched-prs'
import type { PrView } from '../types'
import { press } from '../core/runtime/host-press'
import { NO_HOLDS } from '../core/view/timing'
import { feedbackOf, feedbackText } from '../core/view/feedback'
import { checkRowId, isBlockPressShown, prBlockRows, prMarkId, prRowWaits } from '../core/view/pr-rows'
import { checkActions } from '../core/view/pr-tab'
import { prPressEffect } from '../core/view/pr-press'
import { upgradeSession } from '../core/view/session-files'
import { EMPTY } from '../core/domain/ledger'
import { checkKey } from '../core/domain/prs'
import { fakeHost } from './session-fake-host'
import { FIX_REF, BLOCKED_PR } from './session-helpers'
import { blockedPrHost } from './session-pr-helpers'

const RUN_77 = 'https://github.com/acme/app/actions/runs/77/job'

async function cancelledRunHost(isRunningOnGitHub: () => boolean) {
  const { host } = fakeHost(async () => null)
  const ghRuns: string[][] = []
  const refreshes: number[] = []
  let ghAnswer = { exitCode: 0, stdout: '', stderr: '' }
  let duringGh = async () => {}
  const checks = [
    { name: 'e2e', bucket: 'cancelled' as const, url: `${RUN_77}/9`, workflow: 'CI' },
    { name: 'e2e-mac', bucket: 'cancelled' as const, url: `${RUN_77}/10`, workflow: 'CI' },
  ]
  host.gh = {
    ...host.gh,
    find: async () => 'gh',
    run: () => async args => {
      ghRuns.push(args)
      await duringGh()
      return ghAnswer
    },
  }
  host.refreshPrs = async () => {
    refreshes.push(ghRuns.length)
    const bucket = isRunningOnGitHub() ? ('pending' as const) : ('cancelled' as const)
    const at = await host.now()
    await host.update(s =>
      withFetchedPrs(
        s,
        { [FIX_REF]: { ...BLOCKED_PR, checks: checks.map(c => ({ ...c, bucket })), fetchedAt: at } },
        null,
        false,
        at,
      ),
    )
  }
  await host.update(s => ({
    ...s,
    ledger: { ...s.ledger, prs: [FIX_REF] },
    prViews: { ...s.prViews, views: { [FIX_REF]: { ...BLOCKED_PR, checks } } },
  }))
  const shownOn = async (rowId: string) => {
    const s = await host.read()
    const f = feedbackOf(rowId, s.lastActions[rowId], undefined, s.presence, await host.now())
    return f ? feedbackText(f, 'terminal') : null
  }
  const blockShows = async () => {
    const s = await host.read()
    return isBlockPressShown(s.prViews.views[FIX_REF]!, s.lastActions) ? shownOn(prMarkId(FIX_REF)) : null
  }
  const rerun = (name: string) =>
    press(host, { action: 'check-rerun', ref: FIX_REF, check: checkKey({ name, workflow: 'CI' }) }, false, NO_HOLDS)
  const answer = (a: typeof ghAnswer) => {
    ghAnswer = a
  }
  const whileGhRuns = (f: () => Promise<void>) => {
    duringGh = f
  }

  return { host, ghRuns, refreshes, shownOn, blockShows, rerun, answer, whileGhRuns }
}

test('Re-run reads the PR on GitHub first, and starts nothing when the check is no longer cancelled there', async () => {
  const t = await cancelledRunHost(() => true)

  expect((await t.rerun('e2e')).note).toBe('stale')
  expect(t.ghRuns).toEqual([])
  expect(t.refreshes).toEqual([0])
})

test('Re-run asks gh to re-run the run, and the PR block says it started once the refresh shows the run running and drops the row', async () => {
  let isStarted = false
  const t = await cancelledRunHost(() => isStarted)
  const sibling: { isOut?: boolean; note?: string | null; block?: string | null } = {}
  t.whileGhRuns(async () => {
    t.whileGhRuns(async () => {})
    const s = await t.host.read()
    const pr = s.prViews.views[FIX_REF]!
    const presses = { lastActions: s.lastActions, turns: s.presence, now: await t.host.now() }
    sibling.isOut = checkActions(pr, pr.checks[1]!, presses).actions.find(a => a.label === 'Re-run')?.isOut
    sibling.note = (await t.rerun('e2e-mac')).note
    sibling.block = await t.blockShows()
    isStarted = true
  })

  expect((await t.rerun('e2e')).note).toBe(null)
  expect(t.ghRuns).toEqual([['run', 'rerun', '77', '--failed', '-R', 'acme/app']])
  expect(sibling).toEqual({ isOut: true, note: 'stale', block: null })
  expect(t.refreshes).toEqual([0, 1])
  const pr = (await t.host.read()).prViews.views[FIX_REF]!
  expect(prBlockRows(pr, false, { thread: () => 'thread', check: c => c.name }).rows).toEqual([])
  expect(await t.blockShows()).toBe('✓ Started a re-run of CI')
})

test('Re-run reads GitHub refusing a run that is already running as started, and refreshes after any other refusal too', async () => {
  const running = await cancelledRunHost(() => false)
  running.answer({ exitCode: 1, stdout: '', stderr: 'run 77 cannot be rerun; This workflow is already running\n' })
  await running.rerun('e2e')
  expect(await running.shownOn(checkRowId(FIX_REF, 'CI / e2e'))).toBe('✓ Started a re-run of CI')
  expect(await running.blockShows()).toBe(null)

  const refused = await cancelledRunHost(() => false)
  refused.answer({ exitCode: 1, stdout: '', stderr: 'HTTP 403: Resource not accessible by integration\n' })
  await refused.rerun('e2e')
  expect(refused.refreshes).toEqual([0, 1])
  expect(await refused.blockShows()).toBe(null)
  expect(await refused.shownOn(checkRowId(FIX_REF, 'CI / e2e'))).toBe(
    'Could not start a re-run of CI: HTTP 403: Resource not accessible by integration',
  )
})

const SAME_NAME_CHECKS: PrView['checks'] = [
  { name: 'test', bucket: 'fail', url: 'https://github.com/acme/app/actions/runs/5/job/1', workflow: 'CI' },
  { name: 'test', bucket: 'fail', url: 'https://github.com/acme/app/actions/runs/6/job/2', workflow: 'Nightly' },
]

test('two checks with one name in different workflows are two rows, and Fix and Open log on one act on that check', async () => {
  const pr = { ...BLOCKED_PR, mergeable: 'MERGEABLE', checks: SAME_NAME_CHECKS }
  const [ci, nightly] = SAME_NAME_CHECKS.map(checkKey) as [string, string]
  const t = await blockedPrHost((p, at) => ({ ...p, fetchedAt: at }), pr)
  expect(prRowWaits([pr], {}).map(r => r.id)).toEqual([checkRowId(FIX_REF, ci), checkRowId(FIX_REF, nightly)])
  expect(prPressEffect(pr, { action: 'log', ref: FIX_REF, check: ci })).toEqual({
    kind: 'open',
    target: SAME_NAME_CHECKS[0]!.url,
    name: 'the log',
  })

  expect((await press(t.host, { action: 'check-fix', ref: FIX_REF, check: nightly }, false, NO_HOLDS)).note).toBe(null)
  expect(t.delivered.map(m => m.split('\n')[0])).toEqual([
    `The Nightly / test check failed on PR #12 (https://github.com/acme/app/pull/12). Read its log (${SAME_NAME_CHECKS[1]!.url}), find the cause, fix it in code, and verify.`,
  ])
  const s = await t.host.read()
  expect(prRowWaits([s.prViews.views[FIX_REF]!], s.lastActions).map(r => r.isWaiting)).toEqual([true, false])
})

test('a check saved by its name alone loads named by workflow and name when one check has that name, and loading twice changes nothing', () => {
  const checks: PrView['checks'] = [
    { name: 'lint', bucket: 'fail', url: null, workflow: 'CI' },
    ...SAME_NAME_CHECKS,
    { name: 'deploy', bucket: 'fail', url: null },
  ]
  const last = { kind: 'handoff' as const, action: 'check-fix', text: 'Fix', at: 1 }
  const old = (name: string) => checkRowId(FIX_REF, name)
  const loaded = upgradeSession({
    prViews: { views: { [FIX_REF]: { ...BLOCKED_PR, checks } }, branchRef: null, isFetching: false },
    lastActions: { [old('lint')]: last, [old('test')]: last, [old('deploy')]: last },
    sent: [{ text: 'Fix lint', press: null, at: 1, row: old('lint') }],
    ledger: {
      ...EMPTY,
      prOrder: {
        refs: [FIX_REF],
        label: null,
        why: null,
        statuses: { [FIX_REF]: { status: 'blocked', threads: [], failing: ['lint', 'test', 'deploy'] } },
        dismissed: [],
        by: 'Claude',
        at: 1,
      },
    },
  })

  expect(Object.keys(loaded.lastActions)).toEqual([old('CI / lint'), old('test'), old('deploy')])
  expect(loaded.sent.map(x => x.row)).toEqual([old('CI / lint')])
  expect(loaded.ledger.prOrder?.statuses?.[FIX_REF]?.failing).toEqual(['CI / lint', 'test', 'deploy'])
  expect(upgradeSession(loaded)).toEqual(loaded)
})
