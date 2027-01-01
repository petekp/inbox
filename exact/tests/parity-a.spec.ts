import { expect, test } from 'bun:test'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { sessionSummaryOf } from '../../core/remote/summary'
import { STOPPED_WARNING } from '../../core/view/stopped-warning'
import { FINDING_GROUPS } from '../../core/view/help'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import { rankedStatusOf } from '../../core/view/pr-order'
import { prThreadId } from '../../core/view/pr-rows'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import type { Result } from '../app.contract'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { helpView } from '../bridge/help-view'
import { projectInbox } from '../bridge/inbox-projection'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import type { Terminal } from '../bridge/core'
import { terminalNamer } from '../bridge/terminal-name'
import { fixtureSession } from '../tools/fixture-state'
import { SCOPE_ALL_ID } from '../view-limits'
import { startFixture } from './fixture-server'

function makeSummary(overrides: Partial<SessionSummary> & { sessionId: string }): SessionSummary {
  const host = overrides.host ?? 'local'
  return {
    format: 1,
    sessionKey: overrides.sessionKey ?? sessionKeyOf('herdr', host, overrides.sessionId),
    sessionId: overrides.sessionId,
    provider: 'herdr',
    client: 'claude-code',
    host,
    name: overrides.name ?? overrides.sessionId,
    project: '/repo/inbox',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: overrides.writtenAt ?? 1_700_000_000_000,
    pid: null,
    goal: overrides.goal ?? null,
    head: overrides.head ?? null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    counts: {
      needsYou: overrides.asks?.length ?? 0,
      findings: overrides.findings?.length ?? 0,
      prs: overrides.prs?.length ?? 0,
    },
    asks: overrides.asks ?? [],
    findings: overrides.findings ?? [],
    prs: overrides.prs ?? [],
    delegates: overrides.delegates ?? [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['answer', 'done', 'dismiss', 'type', 'resume'] },
  }
}

test('scoped asks, findings, PRs, and status use shared ages, inline markdown, FINDING_GROUPS, plural, and tree clearance', () => {
  const now = 1_700_000_000_000
  const s1 = makeSummary({
    sessionId: 's1',
    name: '✳ Main work · Claude',
    goal: 'Ship **v2** with `exact`',
    writtenAt: now,
    delegates: [{ name: 'Check `lint`', status: 'finished', summary: 'Passed **all** checks' }],
    asks: [
      {
        id: 'q-old',
        kind: 'question',
        title: 'Ship **v2** with `shortAgo`?',
        context: 'See [spec](https://example.com/spec)',
        options: ['Ship'],
        rec: 'Ship',
        recReason: 'Fixes `age` in **All**',
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 7 * 24 * 60 * 60_000,
        holdsUp: ['**Release**'],
        actions: ['Ship'],
      },
      {
        id: 'q-hours',
        kind: 'question',
        title: 'Hours old ask?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 8 * 60 * 60_000,
        holdsUp: [],
        actions: [],
      },
      {
        id: 'q-now',
        kind: 'question',
        title: 'Fresh ask?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 45_000,
        holdsUp: [],
        actions: [],
      },
    ],
    findings: [
      {
        id: 'f-issue',
        kind: 'issue',
        title: 'Broken `mark` in **Findings**',
        detail: 'Uses `FINDING_GROUPS`',
        path: null,
        at: now - 3 * 60 * 60_000,
      },
      {
        id: 'f-opp',
        kind: 'opportunity',
        title: 'Simplify **drawer**',
        detail: null,
        path: null,
        at: now - 15 * 60_000,
      },
    ],
    prs: [
      {
        ref: 'org/repo#12',
        number: 12,
        title: 'Clean PR detail',
        status: 'Ready to merge',
        tone: 'notice',
        isBranchOwner: true,
        updatedAt: now,
        actions: [],
        headSha: 'abc',
      },
    ],
  })
  const s2 = makeSummary({
    sessionId: 's2',
    name: '● Helper · Codex',
    writtenAt: now,
    findings: [
      {
        id: 'f-only-opp',
        kind: 'opportunity',
        title: 'One opportunity',
        detail: null,
        path: null,
        at: now - 20_000,
      },
    ],
    prs: [
      {
        ref: 'org/repo#12',
        number: 12,
        title: 'Clean PR detail',
        status: 'Ready to merge',
        tone: 'notice',
        isBranchOwner: false,
        updatedAt: now - 1000,
        actions: [],
        headSha: 'abc',
      },
    ],
  })

  const solo = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [s1], mode: 'desktop', now })
  expect(solo.view.statusDetail).toBe('1 session · 0 running · 3 waiting')

  const { view } = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [s1, s2],
    degraded: [
      { provider: 'herdr', host: 'box', cause: 'unreachable', why: 'down', since: now, affectedSessionKeys: [] },
    ],
    mode: 'desktop',
    now,
  })
  expect(view.statusDetail).toBe('2 sessions · 0 running · 3 waiting')

  const byTitle = (t: string) => view.asks.find(a => a.title === t)
  expect(byTitle('Ship **v2** with `shortAgo`?')?.age).toBe('7d')
  expect(byTitle('Hours old ask?')?.age).toBe('8h')
  expect(byTitle('Fresh ask?')?.age).toBe('1m')

  const mdAsk = byTitle('Ship **v2** with `shortAgo`?')
  expect(mdAsk?.titleParts.some(p => p.bold && p.text === 'v2')).toBe(true)
  expect(mdAsk?.titleParts.some(p => p.code && p.text === 'shortAgo')).toBe(true)
  expect(mdAsk?.detailParts.some(p => p.href === 'https://example.com/spec')).toBe(true)
  expect(mdAsk?.holdsUpParts.some(p => p.bold && p.text === 'Release')).toBe(true)
  expect(mdAsk?.options[0]?.reason.some(p => p.code && p.text === 'age')).toBe(true)

  const statusAsk = view.statusRows.find(r => r.kind === 'ask' && r.ask === mdAsk?.id)
  expect(statusAsk?.title).toBe('Ship v2 with shortAgo?')
  const statusNode = view.statusRows.find(r => r.id === `scoped-node ${s1.sessionKey}`)
  expect(statusNode?.detail).toBe('Ship v2 with exact')
  const statusDel = view.statusRows.find(r => r.kind === 'child')
  expect(statusDel?.title).toBe('Check lint')
  expect(statusDel?.detail).toBe('Passed all checks')

  const issueRow = view.findings.find(f => f.title.includes('Broken'))
  const oppRow = view.findings.find(f => f.title.includes('Simplify'))
  expect(issueRow).toMatchObject({
    mark: FINDING_GROUPS.issue.mark,
    markTone: FINDING_GROUPS.issue.tone,
    age: '3h',
  })
  expect(issueRow?.titleParts.some(p => p.code && p.text === 'mark')).toBe(true)
  expect(issueRow?.detailParts.some(p => p.code && p.text === 'FINDING_GROUPS')).toBe(true)
  expect(oppRow).toMatchObject({
    mark: FINDING_GROUPS.opportunity.mark,
    markTone: FINDING_GROUPS.opportunity.tone,
    age: '15m',
  })

  expect(view.prLines[0]?.detail).toBe('Main work · Ready to merge · Also mentioned in Helper')
  expect(view.statusError).toBe('')
})

test('single-session projection keeps remote file opens, settled ages clear, quiet/empty status, and PR stopped warnings only in openDetail', async () => {
  const now = 1_700_000_000_000
  const state = fixtureSession(now)
  const firstPr = Object.values(state.prViews.views)[0]
  if (firstPr) {
    const ranked = rankedStatusOf(firstPr)
    state.ledger.prOrder = {
      refs: [firstPr.ref],
      label: null,
      why: 'Smallest change first',
      statuses: { [firstPr.ref]: { ...ranked, status: ranked.status === 'ready' ? 'draft' : 'ready' } },
      dismissed: [],
      by: 'Claude',
      at: now - 60 * 60_000,
    }
    const addressedThread = firstPr.threads[0]
    if (addressedThread) {
      state.lastActions[prThreadId(firstPr, addressedThread)] = {
        action: 'thread-address',
        kind: 'handoff',
        text: 'Address',
        at: now - 5 * 60_000,
        repliedAt: now - 4 * 60_000,
        turnsStarted: state.presence.turnsStarted,
      }
    }
  }
  const firstQuestion = state.ledger.items.find(i => i.kind === 'question')
  if (!firstQuestion) throw new Error('fixture missing question')
  firstQuestion.at = now - 60 * 60_000
  firstQuestion.previewPage = '/repo/previews.html'
  firstQuestion.helps = [
    { kind: 'open', path: 'plan.md' },
    { kind: 'link', url: 'http://localhost:3000/check', name: 'local preview' },
    { kind: 'terminal', command: 'npm test', name: 'tests' },
  ]
  state.lastActions[firstQuestion.id] = {
    action: 'explain',
    kind: 'talk',
    text: 'Explain',
    at: now - 2 * 60_000,
    repliedAt: now - 60_000,
    turnsStarted: state.presence.turnsStarted,
  }
  const secondQuestion = state.ledger.items.find(i => i.kind === 'question' && i.id !== firstQuestion.id)
  if (secondQuestion) {
    secondQuestion.helps = [{ kind: 'terminal', command: 'npm test', name: 'tests' }]
    state.lastActions[secondQuestion.id] = {
      action: 'step-0',
      kind: 'local',
      text: 'Copy tests',
      at: now - 1000,
      turnsStarted: state.presence.turnsStarted,
      result: {
        at: now - 1000,
        state: 'done',
        action: 'step-0',
        parts: [{ kind: 'copy', name: 'tests', isCommand: true, error: null }],
      },
    }
  }
  const settledItem = state.ledger.closed[0]
  if (!settledItem) throw new Error('fixture missing closed item')
  settledItem.at = now - 2000
  if (state.ledger.overview) {
    state.ledger.overview.quietCalls = 6
    state.ledger.overview.changedAt = now - 25 * 60_000
  }

  const projected = await projectInbox(
    'session-1',
    state,
    {
      sessionId: 's1',
      agent: 'Claude',
      signInHost: 'claude-code',
      name: '✳ Main · Claude',
      connected: true,
      waiting: true,
      writtenAt: now,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
      published: state,
      openDialog: { kind: 'permission', text: 'npm test' },
      isReadFailed: true,
      isSendHeld: true,
      isTrimmed: true,
      hooksTrust: 'modified',
      otherMachine: { name: 'buildbox', projectFolder: '/repo', recordsLookCopies: false, canOpenFiles: true },
    },
    now,
    { ...NO_HOLDS, shownSince: now - 10_000 },
    NO_VIEW_PREFERENCES,
  )

  const snap = projected.snapshot
  expect(snap.name).toBe('Main')

  const dialogAsk = snap.asks.find(a => a.id.startsWith('dialog:permission:'))
  expect(dialogAsk?.title).toBe('Allow npm test?')
  expect(dialogAsk?.context).toBe("Answer in Claude's dialog.")
  expect(dialogAsk?.age).toBe('')

  const explainedRow = snap.asks.find(a => a.id === firstQuestion.id)
  expect(explainedRow?.age).toBe('2m')
  expect(explainedRow?.shownActions.some(a => a.reason === STOPPED_WARNING)).toBe(true)

  const openFileBtn = explainedRow?.allActions.find(a => a.label === 'Open plan.md')
  expect(openFileBtn).toBeDefined()
  expect(openFileBtn?.disabled).toBe(false)
  expect(openFileBtn ? projected.allowed.get(openFileBtn.key)?.localEffects : []).toEqual([
    { kind: 'open', target: 'plan.md', name: 'plan.md' },
  ])
  const openPreviewsBtn = explainedRow?.allActions.find(a => a.label === 'Open previews')
  expect(openPreviewsBtn).toBeDefined()
  expect(openPreviewsBtn ? projected.allowed.get(openPreviewsBtn.key)?.localEffects : []).toEqual([
    { kind: 'open', target: '/repo/previews.html', name: 'previews', shows: ['/demo/pinch.png', '/demo/flick.png'] },
  ])
  expect(explainedRow?.allActions.some(a => a.label === 'Copy link to local preview')).toBe(true)
  expect(explainedRow?.allActions.some(a => a.label.startsWith('Copy path to '))).toBe(false)

  const copiedRow = snap.asks.find(a => a.id === secondQuestion?.id)
  expect(copiedRow?.feedback).toContain('Run it on buildbox.')

  const settledRows = snap.asks.filter(a => a.state === 'settled')
  expect(settledRows.length).toBeGreaterThan(0)
  for (const row of settledRows) expect(row.age).toBe('')

  expect(snap.banners.some(b => b.id === 'hooks-trust' && b.title.includes('Codex stopped'))).toBe(true)
  expect(HOOKS_TRUST_TEXT.modified).toContain('Codex stopped')
  expect(snap.banners.some(b => b.id === 'trimmed')).toBe(true)
  expect(snap.fresh).toBe(false)
  expect(snap.statusError).toBe('Not updated in 25m')

  expect(snap.prLines.every(l => !l.feedback.includes(STOPPED_WARNING))).toBe(true)
  expect(snap.prLines.find(l => l.id === 'pr:order')?.openDetail).toContain(STOPPED_WARNING)
  const prThreads = snap.prLines.filter(l => l.kind === 'thread')
  expect(prThreads.length).toBeGreaterThan(0)
  expect(prThreads.some(l => l.openDetail.includes(STOPPED_WARNING))).toBe(true)
  expect(prThreads.some(l => l.feedback.includes('Addressed') && !l.feedback.includes(STOPPED_WARNING))).toBe(true)

  const blank = emptySession()
  const emptyProj = await projectInbox(
    'session-empty',
    blank,
    {
      sessionId: 's-empty',
      agent: 'Claude',
      signInHost: 'claude-code',
      name: 'Empty',
      connected: true,
      waiting: false,
      writtenAt: now,
      fetching: false,
      reliable: true,
      canPublish: true,
      durable: true,
      actions: REMOTE_ACTIONS,
      published: blank,
    },
    now,
    NO_HOLDS,
    NO_VIEW_PREFERENCES,
  )
  expect(emptyProj.snapshot.statusLabel).toBe('')
  expect(emptyProj.snapshot.statusTitle).toBe('Status')
  expect(emptyProj.snapshot.statusDetail).toContain('fills in once the work starts')
  expect(emptyProj.snapshot.statusHeadingActions.some(a => a.label === 'Set a goal')).toBe(true)
})

test('dialog asks keep context, never inherit lastReplyAt, sort first in Needs you now, and hide unknown age in Exact', () => {
  const now = 1_700_000_000_000
  const s = emptySession()
  s.presence.lastReplyAt = now - 106 * 60_000
  const v = sessionView(s, now, SETTLED_MS, NO_HOLDS, {}, false)
  const summary = sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's-dlg'),
    sessionId: 's-dlg',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Dialog test',
    project: '/repo',
    agent: 'Claude',
    writtenAt: now,
    session: s,
    view: v,
    openDialog: { kind: 'permission', text: 'git status' },
    remoteActions: ['resume'],
  })
  const stopped = emptySession()
  stopped.stop = { kind: 'billing', detail: 'limit', apiError: null, resets: null, at: now - 30_000 }
  const stopView = sessionView(stopped, now, SETTLED_MS, NO_HOLDS, {}, false)
  const stopSummary = sessionSummaryOf({
    sessionKey: sessionKeyOf('herdr', 'local', 's-stop'),
    sessionId: 's-stop',
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    name: 'Stopped test',
    project: '/repo',
    agent: 'Claude',
    writtenAt: now,
    session: stopped,
    view: stopView,
    remoteActions: ['resume'],
  })

  expect(summary.asks).toHaveLength(1)
  expect(summary.asks[0]?.at).toBe(0)
  expect(summary.asks[0]?.context).toBe("Answer in Claude's dialog.")

  const exactScoped = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [stopSummary, summary], now })
  const urgent = exactScoped.view.askGroups.find(g => g.id === 'urgent')
  expect(urgent?.rows[0]?.title).toBe('Allow git status?')
  expect(urgent?.rows[0]?.age).toBe('')
  expect(urgent?.rows[0]?.detail).toBe("Answer in Claude's dialog.")
})

test('live view.ts wires openDialog, isSendHeld, isTrimmed, hooksTrust, cleaned header name, and scope Help version', async () => {
  const fixture = await startFixture({
    openDialog: true,
    sendHeld: true,
    trimmed: true,
    hooksTrust: 'modified',
    longAges: true,
  })
  try {
    expect(fixture.view.name).toBe('Release planning')
    expect(
      fixture.view.asks.some(
        a => a.id.startsWith('dialog:permission:') && a.title === 'Allow Claude to run the tests?',
      ),
    ).toBe(true)
    expect(fixture.view.asks.some(a => a.shownActions.some(btn => btn.reason === STOPPED_WARNING))).toBe(true)
    expect(fixture.view.prLines.some(l => l.openDetail.includes(STOPPED_WARNING))).toBe(true)
    expect(fixture.view.prLines.every(l => !l.feedback.includes(STOPPED_WARNING))).toBe(true)
    expect(fixture.view.banners.some(b => b.id === 'hooks-trust')).toBe(true)
    expect(fixture.view.banners.some(b => b.id === 'trimmed')).toBe(true)

    const helpRes = await fixture.fetch(`/api/help?session=${encodeURIComponent(SCOPE_ALL_ID)}`)
    expect(helpRes.ok).toBe(true)
    const help = (await helpRes.json()) as Result<'loadHelp'>
    expect(help.version).toContain('Inbox v')
  } finally {
    await fixture.stop()
  }
})

test('helpView returns Inbox version on scopes without a live session', async () => {
  const scopeHelp = await helpView(SCOPE_ALL_ID)
  expect(scopeHelp.version).toContain('Inbox v')
})

test('two agents in one Herdr tab keep their own names in the header and in the session list', async () => {
  const fixture = await startFixture({ sharedTab: true })
  try {
    expect(fixture.view.name).toBe('Release planning')
    const res = await fixture.fetch(`/api/sessions`)
    const { entries } = (await res.json()) as Result<'loadSessions'>
    const names = entries.map(entry => entry.name)
    expect(names).toContain('Release planning')
    expect(names).toContain('Write the docs')
    expect(names).not.toContain('Docs work')
  } finally {
    await fixture.stop()
  }
})

test('a helper with no tab of its own goes by its own title, not by the tab of the terminal that started it', () => {
  const terminal = (labels: Record<string, string>, title: string): Terminal => ({
    ...{ address: 't-' + title, state: 'live', labels, title },
  })
  const parent = terminal({ where: 'Inbox / Releases', 'herdr.tab': 'tab-1' }, 'Plan the release')
  const helper = terminal({ where: 'Inbox / Releases' }, 'Check the links')
  const nameOf = terminalNamer([parent, helper], 'herdr')

  expect([parent, helper].map(nameOf)).toEqual(['Releases', 'Check the links'])
})
