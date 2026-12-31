import { expect, test } from 'bun:test'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { registerScopedActions, resolveScopedAction } from '../bridge/scoped-targets'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { changeFolds } from '../tools/fold-rules'
import { SCOPE_ALL_ID } from '../view-limits'

function sampleSummary(overrides: Partial<SessionSummary> & { sessionId: string; name: string }): SessionSummary {
  const { sessionId, name, ...rest } = overrides
  return {
    format: 1,
    sessionKey: sessionKeyOf('herdr', 'local', sessionId),
    sessionId,
    provider: 'herdr',
    client: 'Claude',
    host: 'local',
    name,
    project: 'inbox',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'idle',
    writtenAt: 10_000,
    pid: 100,
    goal: 'Goal',
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: { needsYou: 0, findings: 0, prs: 0 },
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['answer', 'done', 'dismiss', 'type', 'resume', 'address'] },
    ...rest,
  }
}

test('scope:all omits ended ghosts from Status, folds Quiet N behind toggle-fold, and groups asks by Tier-1 + domain', () => {
  const now = 10_000
  const quietSession = sampleSummary({ sessionId: 'quiet-1', name: 'Quiet Session', state: 'idle', goal: null })
  const endedSession = sampleSummary({ sessionId: 'ended-1', name: 'Ended Ghost', state: 'ended', goal: null })
  const activeWorker = sampleSummary({
    sessionId: 'wrk-active',
    name: 'Active Worker',
    state: 'running',
    asks: [
      {
        id: 'ask-stop',
        kind: 'stop',
        title: 'Approve shell run?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: 9_000,
        holdsUp: [],
        actions: ['Resume'],
      },
      {
        id: 'ask-q',
        kind: 'question',
        title: 'Pick color token?',
        context: null,
        options: ['Semantic', 'Raw'],
        rec: 'Semantic',
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: 8_000,
        holdsUp: [],
        actions: ['Answer'],
      },
    ],
  })

  const foldedAll = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [activeWorker, quietSession, endedSession],
    now,
  })
  expect(foldedAll.view.statusRows.some(r => r.title.includes('Ended Ghost'))).toBe(false)
  const quietFoldRow = foldedAll.view.statusRows.find(r => r.id === 'scoped-quiet')
  expect(quietFoldRow).toMatchObject({ kind: 'quiet-fold', title: 'Quiet 1', foldOpen: false })
  expect(foldedAll.view.statusRows.some(r => r.title.startsWith('Quiet Session'))).toBe(false)

  const statusPlan = foldedAll.view.foldPlans.find(plan => plan.tab === 'status')
  if (!statusPlan) throw new Error('The All page has no fold plan for Status')
  const place = {
    id: SCOPE_ALL_ID,
    name: 'All sessions',
    tab: 'status',
    asksExpanded: '',
    findsExpanded: '',
    prsExpanded: '',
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
  const openedAll = changeFolds(['first', SCOPE_ALL_ID, statusPlan, place, 'toggle'])
  expect(openedAll.folds).toEqual(['scoped-quiet'])
  const closedAll = changeFolds(['second', SCOPE_ALL_ID, statusPlan, { ...place, folds: openedAll.folds }, 'toggle'])
  expect(closedAll.folds).toEqual([])

  const unfoldedAll = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [activeWorker, quietSession, endedSession],
    folds: ['scoped-quiet'],
    localHost: 'dev-laptop.local',
    now,
  })
  expect(unfoldedAll.view.statusRows.find(r => r.id === 'scoped-quiet')?.foldOpen).toBe(true)
  expect(unfoldedAll.view.statusRows.some(r => r.title === 'Quiet Session')).toBe(true)
  expect(unfoldedAll.view.statusRows.filter(r => r.foldOpen).map(r => r.id)).toEqual(['scoped-quiet'])
  expect(unfoldedAll.view.askGroups.map(g => [g.title, g.rows.map(r => r.title)])).toEqual([
    ['Needs you now', ['Approve shell run?']],
    ['Active Worker', ['Pick color token?']],
  ])

  const localMachineWorker = {
    ...activeWorker,
    sessionKey: sessionKeyOf('herdr', 'dev-laptop.local', 'local-host-1'),
    host: 'dev-laptop.local',
    name: 'Local Tab',
  }
  const remoteWorker = {
    ...activeWorker,
    sessionKey: sessionKeyOf('herdr', 'box-2', 'remote-host-1'),
    sessionId: 'remote-host-1',
    host: 'box-2',
    name: 'Remote Tab',
  }
  const hostScoped = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [localMachineWorker, remoteWorker],
    localHost: 'dev-laptop.local',
    now,
  })
  const nodeTitles = hostScoped.view.statusRows.filter(r => r.id.startsWith('scoped-node ')).map(r => r.title)
  expect(nodeTitles).toContain('Local Tab')
  expect(nodeTitles).toContain('Remote Tab (box-2)')
})

test('a GitLab merge request in the scoped view opens its own web page, named as GitLab names it', () => {
  const summary = sampleSummary({
    sessionId: 's-gitlab',
    name: 'GitLab work',
    prs: [
      {
        ref: 'gitlab.com/group/sub/project!12',
        url: 'file:///Applications/Calculator.app',
        number: 12,
        title: 'Add the export',
        status: 'Ready to merge',
        tone: 'notice',
        isBranchOwner: true,
        updatedAt: 10_000,
        actions: [],
        headSha: 'b2',
      },
    ],
  })
  const { view, actions } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [summary], now: 10_000 })
  registerScopedActions(actions)
  const open = view.prLines[0]?.controls[0]

  expect(view.prLines[0]?.href).toBe('https://gitlab.com/group/sub/project/-/merge_requests/12')
  expect(open).toMatchObject({ label: 'Open merge request', disabled: false })
  expect(view.prLines[0]?.controls.map(c => [c.label, c.hotkey])).toEqual([['Open merge request', '']])
  expect(resolveScopedAction(open?.key ?? '')?.localEffects?.[0]?.name).toBe('merge request !12')
})

test('a scoped PR the branch does not own offers Dismiss, and one with no page offers no Open', () => {
  const pr = (ref: string, number: number, extra: object) => ({
    ref,
    number,
    title: `PR ${number}`,
    status: 'Needs review',
    tone: 'notice' as const,
    isBranchOwner: false,
    updatedAt: 10_000,
    actions: [],
    headSha: `c${number}`,
    ...extra,
  })
  const summary = sampleSummary({
    sessionId: 's-prs',
    name: 'PR work',
    prs: [pr('github.com/acme/app#7', 7, { url: 'https://github.com/acme/app/pull/7' }), pr('a b/g!1', 1, {})],
  })
  const { view } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [summary], now: 10_000 })
  const controlsOf = (title: string) => view.prLines.find(l => l.title === title)?.controls.map(c => c.label)

  expect(controlsOf('PR 7')).toEqual(['Open PR', 'Dismiss'])
  expect(controlsOf('PR 1')).toEqual(['Dismiss'])
})

test('All names each answering session whose host is not reading presses, and leaves out ended and unreachable ones', () => {
  const sessions = [
    sampleSummary({ sessionId: 'alpha', name: 'Alpha', state: 'running' }),
    sampleSummary({ sessionId: 'beta', name: 'Beta', state: 'idle' }),
    sampleSummary({ sessionId: 'gone', name: 'Gone', state: 'ended' }),
    sampleSummary({ sessionId: 'far', name: 'Far', state: 'unreachable', unreachableSince: 9_000 }),
    sampleSummary({ sessionId: 'fine', name: 'Fine', state: 'idle' }),
  ]
  const notTaking = new Set(['alpha', 'beta', 'gone', 'far'].map(id => sessionKeyOf('herdr', 'local', id)))
  const bannersOf = (isNotTakingPresses?: (key: string) => boolean) =>
    projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: sessions, now: 10_000, isNotTakingPresses }).view.banners

  expect(bannersOf(key => notTaking.has(key)).filter(b => b.id === 'not-taking-presses')).toEqual([
    {
      id: 'not-taking-presses',
      title: "Alpha and Beta aren't picking up what you press here.",
      body: 'Go to each one to see how to fix it.',
      tone: 'warning',
      key: '',
      label: '',
      disabled: false,
    },
  ])
  expect(bannersOf().filter(b => b.id === 'not-taking-presses')).toEqual([])
})
