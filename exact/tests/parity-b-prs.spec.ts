import { describe, expect, test } from 'bun:test'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { prRefreshFailedText } from '../../core/view/pr-rows'
import { shortAgo } from '../../core/view/rows'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { LastAction } from '../../types'
import type { Result } from '../app.contract'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { finalizeSessionSnapshot, projectInbox } from '../bridge/inbox-projection'
import { projectPrs } from '../bridge/pr-view'
import { fixtureSession } from '../tools/fixture-state'
import { advanceMotion } from '../tools/motion-rules'
import { advanceSelection } from '../tools/selection-rules'

const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 's-parity-b-prs',
  terminal: 't1',
}

describe('Parity PR B — the PRs tab', () => {
  test('PARITY 6: thread and check ages, shortAgo feedback, the gh warning, and a tab whose every PR was dismissed', async () => {
    const now = 1_700_000_000_000
    const base = fixtureSession(now)
    const dismissedRef = 'acme/visor#41'
    const openRef = 'acme/visor#31'
    const openPr = base.prViews.views[openRef]
    if (!openPr) throw new Error('Expected open PR in fixture')
    openPr.error = 'GraphQL timeout'
    openPr.threads = [
      {
        id: 'T1',
        author: 'alex',
        path: 'src/a.ts',
        line: 12,
        body: 'Check null case',
        url: 'https://github.com/acme/visor/pull/31#discussion_r1',
        at: now - 45 * 60_000,
        reply: null,
        isWaiting: true,
        isOutdated: false,
        isLinesChanged: false,
      },
    ]
    openPr.checks = [
      {
        name: 'unit',
        workflow: 'CI',
        bucket: 'fail',
        url: 'https://github.com/acme/visor/actions/runs/1',
        startedAt: now - 14 * 60_000,
        finishedAt: now - 12 * 60_000,
      },
    ]
    const state = {
      ...base,
      ledger: {
        ...base.ledger,
        prs: [openRef, dismissedRef],
        prOrder: null,
      },
      prViews: {
        ...base.prViews,
        views: { [openRef]: openPr },
        isGhSignedOut: true,
      },
      lastActions: {
        [`pr:${dismissedRef}`]: {
          kind: 'mark' as const,
          action: 'pr-dismiss',
          text: 'Dismissed',
          at: now - 2 * 60 * 60_000,
          turnsStarted: base.presence.turnsStarted,
          prTitle: 'Dismissed feature PR',
        },
        [`${openRef} check CI / unit`]: {
          kind: 'handoff' as const,
          action: 'check-fix',
          text: 'Fix',
          at: now - 5 * 60_000,
          turnsStarted: base.presence.turnsStarted,
          repliedAt: now - 4 * 60_000,
        },
      },
    }

    const projected = await projectInbox(
      binding,
      state,
      {
        sessionId: binding.session,
        published: state,
        agent: 'Claude',
        signInHost: 'claude-code',
        name: 'PR check',
        connected: true,
        waiting: false,
        writtenAt: now,
        fetching: false,
        reliable: true,
        canPublish: true,
        durable: true,
        actions: REMOTE_ACTIONS,
      },
      now,
      NO_HOLDS,
      NO_VIEW_PREFERENCES,
    )

    const { snapshot } = projected
    expect(snapshot.prNoticeTone).toBe('warning')
    expect(snapshot.prNotice).not.toBe('')
    expect(snapshot.prEmptyTitle).toBe('')

    const errorLine = snapshot.prLines.find(l => l.id === `${openRef}-error`)
    expect(errorLine?.title).toBe(prRefreshFailedText('GraphQL timeout'))
    expect(errorLine?.failed).toBe(true)

    const threadLine = snapshot.prLines.find(l => l.kind === 'thread')
    const checkLine = snapshot.prLines.find(l => l.kind === 'check')
    expect(threadLine?.age).toBe(shortAgo(45 * 60_000))
    expect(checkLine?.age).toBe(shortAgo(12 * 60_000))
    expect(checkLine?.feedback).toContain(` · ${shortAgo(5 * 60_000)}`)
    expect(checkLine?.feedback).not.toContain('ago')

    const closedOnlyState = {
      ...state,
      ledger: { ...state.ledger, prs: [] },
      prViews: { ...state.prViews, branchRef: null, views: {}, isGhSignedOut: false },
    }
    const closedOnlyView = sessionView(closedOnlyState, now, SETTLED_MS, NO_HOLDS)
    const closedOnlyIdle = projectPrs(closedOnlyView, { ...closedOnlyState.prViews, isFetching: false }, 'Claude', now)
    expect(closedOnlyIdle.prLines).toEqual([])
    expect(closedOnlyIdle.prEmptyTitle).not.toBe('')

    const fullSnap = finalizeSessionSnapshot(snapshot, 'k1', 'active', false)
    const blank: Result<'advanceMotion'> = {
      session: '',
      signature: '',
      asks: [],
      finds: [],
      prs: [],
      holds: false,
      heldUntil: 0,
      asksEmptied: false,
      findsEmptied: false,
      deadline: 0,
    }
    const withOpenBlock = advanceMotion(['m1', fullSnap, '', '', '', '', '', blank, 100, false, []])
    const blockLeavingSnap = {
      ...fullSnap,
      prLines: fullSnap.prLines.filter(l => l.id !== `pr:${openRef}`),
    }
    const leavingFrame = advanceMotion(['m2', blockLeavingSnap, '', '', '', '', '', withOpenBlock, 120, false, []])
    expect(leavingFrame.prs.some(r => r.id === `pr:${openRef}`)).toBe(false)
    expect(leavingFrame.holds).toBe(true)
    const settledFrame = advanceMotion(['m3', blockLeavingSnap, '', '', '', '', '', leavingFrame, 10_000, false, []])
    expect(settledFrame.holds).toBe(false)
  })

  test('a thread whose lines changed since its comment says so once, in its closed row and in its open one', () => {
    const now = 1_700_000_000_000
    const state = fixtureSession(now)
    const view = sessionView(state, now, SETTLED_MS, NO_HOLDS)
    const drawn = view.prs.drawn.map(d => ({
      ...d,
      pr: { ...d.pr, threads: d.pr.threads.map(t => ({ ...t, isWaiting: true, isLinesChanged: true })) },
    }))
    const { prLines } = projectPrs(
      { ...view, lastActions: {}, prs: { ...view.prs, drawn } },
      state.prViews,
      'Claude',
      now,
    )
    const threads = prLines.filter(line => line.kind === 'thread')

    expect(threads.length).toBeGreaterThan(0)
    for (const { detail, openDetail } of threads) {
      expect(detail.match(/lines changed/gi)).toHaveLength(1)
      expect(openDetail.match(/lines changed/gi)).toHaveLength(1)
    }
  })

  test('a PR opened from Status opens none of its rows, j and k step to the rows beside it, and the cursor moves to a row once the PR is gone', () => {
    const now = 1_700_000_000_000
    const state = fixtureSession(now)
    const view = sessionView(state, now, SETTLED_MS, NO_HOLDS)
    const { prLines } = projectPrs(view, { ...state.prViews, isFetching: false }, 'Claude', now)
    const block = prLines.find(line => line.kind === 'block')
    const threads = prLines.filter(line => line.kind === 'thread' || line.kind === 'check')
    const drawnPr = view.prs.drawn.find(d => d.pr.threads.length > 0)
    if (!drawnPr) throw new Error('Expected a PR with threads in the fixture')
    const drawn = [40, 41, 42].map(number => {
      const ref = `acme/visor#${number}`
      return {
        ...drawnPr,
        pr: { ...drawnPr.pr, ref, number, threads: number === 41 ? [] : drawnPr.pr.threads, checks: [] },
      }
    })
    const three = projectPrs({ ...view, prs: { ...view.prs, drawn } }, state.prViews, 'Claude', now).prLines
    const at = (number: number) => three.findIndex(line => line.id === `pr:acme/visor#${number}`)
    const rowsIn = (lines: typeof three) => lines.filter(line => line.kind === 'thread').map(line => line.id)
    const [above, under] = [rowsIn(three.slice(0, at(41))), rowsIn(three.slice(at(42)))]
    const stepsFrom = (number: number): (string | undefined)[] => [three[at(number)]?.next, three[at(number)]?.previous]
    expect(stepsFrom(40)).toEqual([above[0], under.at(-1)])
    expect(stepsFrom(41)).toEqual([under[0], above.at(-1)])
    expect(stepsFrom(42)).toEqual([under[0], above.at(-1)])
    const first = threads.find(line => line.waiting)
    if (!block || !first) throw new Error('Expected a PR with a waiting row in the fixture')
    const inbox = { key: 'k1', asks: [], findings: [], prLines } as unknown as Result<'loadInbox'>
    const place = {
      id: 'k1',
      name: 'PR check',
      tab: 'prs',
      asksExpanded: '',
      findsExpanded: '',
      prsExpanded: block.id,
      asksTop: 0,
      findsTop: 0,
      statusTop: 0,
      prsTop: 0,
      leftAt: 0,
      reply: '',
      options: [],
      folds: [],
      collapsed: [],
      collapses: [],
    }
    const before = {
      session: 'k1',
      signature: 's1',
      asks: '',
      finds: '',
      prs: first.id,
      askIds: [],
      findIds: [],
      prIds: threads.map(line => line.id),
      askIndex: 0,
      findIndex: 0,
      prIndex: 0,
    }
    expect(advanceSelection(['s2', inbox, place, before]).prs).toBe(block.id)
    const withoutPr = { ...inbox, prLines: prLines.filter(line => line.id !== block.id) }
    expect(advanceSelection(['s2', withoutPr, place, before]).prs).toBe(first.id)

    const fix = { kind: 'handoff', action: 'thread-fix', text: 'Fix', at: now, turnsStarted: 0 } as const
    const after = (delivery: LastAction['delivery']) => {
      const pressed = { ...state, lastActions: { ...state.lastActions, [first.id]: { ...fix, delivery } } }
      const drawnNow = projectPrs(sessionView(pressed, now, SETTLED_MS, NO_HOLDS), state.prViews, 'Claude', now)
      const only = { ...inbox, prLines: drawnNow.prLines.filter(line => line.id === first.id) }
      return advanceSelection(['s2', only, { ...place, prsExpanded: '' }, { ...before, prs: '', prIds: [] }]).prs
    }
    expect(after({ state: 'failed', reason: 'No session' })).toBe(first.id)
    expect(after({ state: 'arrived' })).toBe('')
  })
})
