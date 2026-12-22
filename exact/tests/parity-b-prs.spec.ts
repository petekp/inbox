import { describe, expect, test } from 'bun:test'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { noOpenPrsText } from '../../core/view/empty-tab'
import { PR_REOPEN_FAILED_LABEL, PR_REOPENING_LABEL } from '../../core/view/pr-closed'
import { prRefreshFailedText } from '../../core/view/pr-rows'
import { shortAgo } from '../../core/view/rows'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Result } from '../app.contract'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { finalizeSessionSnapshot, projectInbox } from '../bridge/inbox-projection'
import { projectPrs } from '../bridge/pr-view'
import { projectRowGroups } from '../bridge/row-view'
import { viewRequest } from '../bridge/view-request'
import { fixtureSession } from '../tools/fixture-state'
import { changeFolds } from '../tools/fold-rules'
import { advanceMotion } from '../tools/motion-rules'
import { advanceSelection } from '../tools/selection-rules'

const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 's-parity-b-prs',
  terminal: 't1',
}

describe('Parity PR B — PRs tab and Closed list paging', () => {
  test('PARITY 6: PR Closed list, Reopen states, thread/check ages, shortAgo feedback, gh warning, noOpenPrsText, and Fold All pr', async () => {
    const now = 1_700_000_000_000
    const base = fixtureSession(now)
    const dismissedRef = 'acme/visor#41'
    const reopeningRef = 'acme/visor#42'
    const failedRef = 'acme/visor#43'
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
        prs: [openRef, reopeningRef, failedRef],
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
        [`pr:${reopeningRef}`]: {
          kind: 'local' as const,
          action: 'pr-undo',
          text: 'Reopen',
          at: now - 3_000,
          dismissedAt: now - 90 * 60_000,
          turnsStarted: base.presence.turnsStarted,
          prTitle: 'Reopening feature PR',
          result: {
            state: 'pending' as const,
            action: 'pr-undo',
            at: now - 3_000,
            parts: [{ kind: 'refresh-prs' as const, name: 'PR #42', isCommand: false, error: null }],
          },
        },
        [`pr:${failedRef}`]: {
          kind: 'local' as const,
          action: 'pr-undo',
          text: 'Reopen',
          at: now - 4_000,
          dismissedAt: now - 120 * 60_000,
          turnsStarted: base.presence.turnsStarted,
          prTitle: 'Failed reopen PR',
          result: {
            state: 'failed' as const,
            action: 'pr-undo',
            at: now - 4_000,
            parts: [{ kind: 'refresh-prs' as const, name: 'PR #43', isCommand: false, error: 'network down' }],
          },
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

    const { snapshot, allowed, versions } = projected
    expect(snapshot.prClosedLabel).toBe('3 closed')
    expect(snapshot.prNoticeTone).toBe('warning')
    expect(snapshot.prNotice).not.toBe('')
    expect(snapshot.prEmptyTitle).toBe('')
    expect(snapshot.prNoOpenText).toBe('')

    const dismissed = snapshot.prClosed.find(r => r.id === `pr:${dismissedRef}`)
    const reopening = snapshot.prClosed.find(r => r.id === `pr:${reopeningRef}`)
    const failed = snapshot.prClosed.find(r => r.id === `pr:${failedRef}`)
    expect(dismissed?.actions.map(a => a.label)).toEqual(['Reopen'])
    const reopenKey = dismissed?.actions[0]?.key ?? ''
    expect(allowed.get(reopenKey)).toMatchObject({
      press: { action: 'pr-undo', ref: dismissedRef },
      disabled: false,
    })
    expect(versions.get(`pr:${dismissedRef}`)).toBe(snapshot.prVersion)
    expect(reopening).toMatchObject({ outcome: PR_REOPENING_LABEL, running: true, failed: false, actions: [] })
    expect(failed?.outcome).toContain(PR_REOPEN_FAILED_LABEL)
    expect(failed?.failed).toBe(true)
    expect(failed?.actions.map(a => a.label)).toEqual(['Reopen'])

    const readOnly = finalizeSessionSnapshot(snapshot, 'k1', 'active', true)
    expect(readOnly.prClosed.find(r => r.id === `pr:${dismissedRef}`)?.actions[0]?.disabled).toBe(true)

    const errorLine = snapshot.prLines.find(l => l.id === `${openRef}-error`)
    expect(errorLine?.title).toBe(prRefreshFailedText('GraphQL timeout'))
    expect(errorLine?.failed).toBe(true)

    const threadLine = snapshot.prLines.find(l => l.kind === 'thread')
    const checkLine = snapshot.prLines.find(l => l.kind === 'check')
    expect(threadLine?.age).toBe(shortAgo(45 * 60_000))
    expect(checkLine?.age).toBe(shortAgo(12 * 60_000))
    expect(checkLine?.feedback).toContain(` · ${shortAgo(5 * 60_000)}`)
    expect(checkLine?.feedback).not.toContain('ago')

    const prPlan = snapshot.foldPlans.find(plan => plan.tab === 'prs')
    if (!prPlan) throw new Error('Missing PR fold plan')
    const place = {
      id: 'k1',
      name: 'PR check',
      tab: 'prs',
      asksExpanded: '',
      findsExpanded: '',
      prsExpanded: '',
      asksTop: 0,
      findsTop: 0,
      statusTop: 0,
      prsTop: 0,
      reply: '',
      options: [],
      folds: [],
      earlier: [],
      collapsed: [],
      collapses: [],
    }
    const openedFold = changeFolds(['f1', 'k1', prPlan, place, 'open'])
    expect(openedFold.folds).toContain('pr')
    const closedFold = changeFolds(['f2', 'k1', prPlan, { ...place, folds: openedFold.folds }, 'close'])
    expect(closedFold.folds).not.toContain('pr')

    const closedOnlyState = {
      ...state,
      ledger: { ...state.ledger, prs: [] },
      prViews: { ...state.prViews, branchRef: null, views: {}, isGhSignedOut: false },
    }
    const closedOnlyView = sessionView(closedOnlyState, now, SETTLED_MS, NO_HOLDS)
    const closedOnlyIdle = projectPrs(closedOnlyView, { ...closedOnlyState.prViews, isFetching: false }, 'Claude', now)
    expect(closedOnlyIdle.prEmptyTitle).toBe('')
    expect(closedOnlyIdle.prNoOpenText).toBe(noOpenPrsText(false))
    const closedOnlyFetching = projectPrs(
      closedOnlyView,
      { ...closedOnlyState.prViews, isFetching: true },
      'Claude',
      now,
    )
    expect(closedOnlyFetching.prNoOpenText).toBe(noOpenPrsText(true))

    const fullSnap = finalizeSessionSnapshot(snapshot, 'k1', 'active', false)
    const blank: Result<'advanceMotion'> = {
      session: '',
      signature: '',
      asks: [],
      finds: [],
      prs: [],
      prClosed: [],
      deadline: 0,
    }
    const withOpenBlock = advanceMotion(['m1', fullSnap, '', '', '', '', '', blank, 100, false, []])
    const blockLeavingSnap = {
      ...fullSnap,
      prLines: fullSnap.prLines.filter(l => l.id !== `pr:${openRef}`),
      prClosed: [
        ...fullSnap.prClosed,
        {
          id: `pr:${openRef}`,
          version: fullSnap.prVersion,
          title: [{ id: '0', text: '#31', bold: false, italic: false, code: false, strike: false, href: '' }],
          outcome: 'Dismissed',
          mark: '✕',
          tone: '',
          color: '',
          age: 'now',
          running: false,
          failed: false,
          actions: [],
        },
      ],
    }
    const leavingFrame = advanceMotion(['m2', blockLeavingSnap, '', '', '', '', '', withOpenBlock, 120, false, []])
    expect(leavingFrame.prClosed.some(r => r.id === `pr:${openRef}`)).toBe(false)
    const settledFrame = advanceMotion(['m3', blockLeavingSnap, '', '', '', '', '', leavingFrame, 10_000, false, []])
    expect(settledFrame.prClosed.some(r => r.id === `pr:${openRef}`)).toBe(true)
  })

  test('PARITY 12: Closed lists page 30 per press on Asks, Findings, and PRs, and viewRequest validates earlier', () => {
    const now = 1_700_000_000_000
    const state = structuredClone(emptySession())
    for (let i = 0; i < 35; i++) {
      state.ledger.closed.push({
        id: `i${i + 1}`,
        kind: 'question',
        ask: `Closed question ${i + 1}?`,
        outcome: 'dismissed',
        how: 'dismissed',
        at: now - (i + 1) * 60_000,
      })
      state.ledger.closedFindings.push({
        id: `f${i + 1}`,
        kind: 'issue',
        title: `Closed finding ${i + 1}`,
        detail: '',
        path: null,
        at: now - (i + 1) * 60_000,
        outcome: 'dismissed',
        how: 'dismissed',
        closedAt: now - (i + 1) * 60_000,
      })
      const ref = `acme/repo#${i + 1}`
      state.lastActions[`pr:${ref}`] = {
        kind: 'mark',
        action: 'pr-dismiss',
        text: 'Dismissed',
        at: now - (i + 1) * 60_000,
        turnsStarted: 1,
        prTitle: `PR ${i + 1}`,
      }
    }
    const view = sessionView(state, now, SETTLED_MS, NO_HOLDS)

    const ask0 = projectRowGroups(
      binding,
      view,
      new Map(),
      new Map(),
      REMOTE_ACTIONS,
      now,
      () => '',
      'Claude',
      false,
      [],
    )
    const ask1 = projectRowGroups(binding, view, new Map(), new Map(), REMOTE_ACTIONS, now, () => '', 'Claude', false, [
      'questions',
    ])
    const ask2 = projectRowGroups(binding, view, new Map(), new Map(), REMOTE_ACTIONS, now, () => '', 'Claude', false, [
      'questions',
      'questions',
    ])
    expect(ask0.askGroups[0]?.closed).toHaveLength(3)
    expect(ask0.askGroups[0]?.earlierLabel).toBe('Show 30 earlier')
    expect(ask1.askGroups[0]?.closed).toHaveLength(33)
    expect(ask1.askGroups[0]?.earlierLabel).toBe('Show 2 earlier')
    expect(ask2.askGroups[0]?.closed).toHaveLength(35)
    expect(ask2.askGroups[0]?.earlierLabel).toBe('')

    const find1 = projectRowGroups(
      binding,
      view,
      new Map(),
      new Map(),
      REMOTE_ACTIONS,
      now,
      () => '',
      'Claude',
      false,
      ['issue'],
    )
    const find2 = projectRowGroups(
      binding,
      view,
      new Map(),
      new Map(),
      REMOTE_ACTIONS,
      now,
      () => '',
      'Claude',
      false,
      ['issue', 'issue'],
    )
    expect(ask0.findingGroups[0]?.closed).toHaveLength(3)
    expect(ask0.findingGroups[0]?.earlierLabel).toBe('Show 30 earlier')
    expect(find1.findingGroups[0]?.closed).toHaveLength(33)
    expect(find1.findingGroups[0]?.earlierLabel).toBe('Show 2 earlier')
    expect(find2.findingGroups[0]?.closed).toHaveLength(35)
    expect(find2.findingGroups[0]?.earlierLabel).toBe('')

    const pr0 = projectPrs(view, state.prViews, 'Claude', now, () => '', undefined, false, [])
    const pr1 = projectPrs(view, state.prViews, 'Claude', now, () => '', undefined, false, ['pr'])
    const pr2 = projectPrs(view, state.prViews, 'Claude', now, () => '', undefined, false, ['pr', 'pr'])
    expect(pr0.prClosed).toHaveLength(3)
    expect(pr0.prEarlierLabel).toBe('Show 30 earlier')
    expect(pr1.prClosed).toHaveLength(33)
    expect(pr1.prEarlierLabel).toBe('Show 2 earlier')
    expect(pr2.prClosed).toHaveLength(35)
    expect(pr2.prEarlierLabel).toBe('')

    expect(viewRequest({ earlier: ['questions', 'questions', 'pr'] }).preferences.earlier).toEqual([
      'questions',
      'questions',
      'pr',
    ])
    expect(() => viewRequest({ earlier: [123] })).toThrow('Invalid view preferences.')
  })

  test('Reopen keys past the first three closed rows stay registered when projected without earlier', async () => {
    const now = 1_700_000_000_000
    const state = structuredClone(emptySession())
    for (let i = 0; i < 10; i++) {
      state.ledger.closed.push({
        id: `i${i + 1}`,
        kind: 'question',
        ask: `Closed question ${i + 1}?`,
        outcome: 'dismissed',
        how: 'dismissed',
        at: now - (i + 1) * 60_000,
        item: {
          id: `i${i + 1}`,
          kind: 'question',
          label: null,
          ask: `Closed question ${i + 1}?`,
          options: ['Yes', 'No'],
          rec: null,
          helps: [],
          turn: 1,
          at: now - 3_600_000,
          from: 'record',
        },
      })
      state.ledger.closedFindings.push({
        id: `f${i + 1}`,
        kind: 'issue',
        title: `Closed finding ${i + 1}`,
        detail: '',
        path: null,
        at: now - (i + 1) * 60_000,
        outcome: 'dismissed',
        how: 'dismissed',
        closedAt: now - (i + 1) * 60_000,
      })
      const ref = `acme/repo#${i + 1}`
      state.lastActions[`pr:${ref}`] = {
        kind: 'mark',
        action: 'pr-dismiss',
        text: 'Dismissed',
        at: now - (i + 1) * 60_000,
        turnsStarted: 1,
        prTitle: `PR ${i + 1}`,
      }
    }
    const source = {
      sessionId: binding.session,
      published: state,
      agent: 'Claude',
      signInHost: 'claude-code' as const,
      name: 'Closed reopen check',
      connected: true,
      waiting: false,
      writtenAt: now,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
    }
    const expanded = await projectInbox(binding, state, source, now, NO_HOLDS, {
      folds: ['questions', 'issue', 'pr'],
      earlier: ['questions', 'issue', 'pr'],
      collapsed: [],
      collapses: [],
    })
    const askRow = expanded.snapshot.askGroups[0]?.closed.find(r => r.id === 'i8')
    const findRow = expanded.snapshot.findingGroups[0]?.closed.find(r => r.id === 'f8')
    const prRow = expanded.snapshot.prClosed.find(r => r.id === 'pr:acme/repo#8')
    const askKey = askRow?.actions[0]?.key ?? ''
    const findKey = findRow?.actions[0]?.key ?? ''
    const prKey = prRow?.actions[0]?.key ?? ''
    expect(askKey).not.toBe('')
    expect(findKey).not.toBe('')
    expect(prKey).not.toBe('')

    const onPress = await projectInbox(binding, state, source, now, NO_HOLDS, NO_VIEW_PREFERENCES)
    expect(onPress.snapshot.askGroups[0]?.closed).toHaveLength(3)
    expect(onPress.snapshot.findingGroups[0]?.closed).toHaveLength(3)
    expect(onPress.snapshot.prClosed).toHaveLength(3)
    expect(onPress.allowed.get(askKey)).toEqual({ press: { id: 'i8', action: 'undo' }, disabled: false })
    expect(onPress.allowed.get(findKey)).toEqual({ press: { id: 'f8', action: 'undo' }, disabled: false })
    expect(onPress.allowed.get(prKey)).toEqual({
      press: { action: 'pr-undo', ref: 'acme/repo#8' },
      disabled: false,
    })
    expect(onPress.versions.get('pr:acme/repo#8')).toBe(onPress.snapshot.prVersion)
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
      reply: '',
      options: [],
      folds: [],
      earlier: [],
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
    expect(advanceSelection(['s2', withoutPr, place, before]).prs).toBe(threads[0]?.id ?? '')
  })
})
