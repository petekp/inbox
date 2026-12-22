import { expect, test } from 'bun:test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { sessionSummaryOf } from '../../core/remote/summary'
import { STOPPED_WARNING } from '../../core/view/feedback'
import { rankedStatusOf } from '../../core/view/pr-order'
import { FINDING_GROUPS } from '../../core/view/help'
import { HOOKS_TRUST_TEXT } from '../../core/view/hooks-trust'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { helpView } from '../bridge/help-view'
import { projectInbox } from '../bridge/inbox-projection'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { fixtureSession } from '../tools/fixture-state'
import { SCOPE_ALL_ID } from '../view-limits'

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
    goal: null,
    head: null,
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
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: ['answer', 'done', 'dismiss', 'type', 'resume'] },
  }
}

test('scoped asks and findings use shortAgo, inline markdown, FINDING_GROUPS marks, and cleaned PR session names', () => {
  const now = 1_700_000_000_000
  const s1 = makeSummary({
    sessionId: 's1',
    name: '✳ Main work · Claude',
    writtenAt: now,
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
        at: now - 20_000,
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

  const { view } = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [s1, s2],
    degraded: [
      { provider: 'herdr', host: 'box', cause: 'unreachable', why: 'down', since: now, affectedSessionKeys: [] },
    ],
    mode: 'desktop',
    now,
  })

  const byTitle = (t: string) => view.asks.find(a => a.title === t)
  expect(byTitle('Ship **v2** with `shortAgo`?')?.age).toBe('7d')
  expect(byTitle('Hours old ask?')?.age).toBe('8h')
  expect(byTitle('Fresh ask?')?.age).toBe('now')

  const mdAsk = byTitle('Ship **v2** with `shortAgo`?')
  expect(mdAsk?.titleParts.some(p => p.bold && p.text === 'v2')).toBe(true)
  expect(mdAsk?.titleParts.some(p => p.code && p.text === 'shortAgo')).toBe(true)
  expect(mdAsk?.detailParts.some(p => p.href === 'https://example.com/spec')).toBe(true)
  expect(mdAsk?.holdsUpParts.some(p => p.bold && p.text === 'Release')).toBe(true)
  expect(mdAsk?.options[0]?.reason.some(p => p.code && p.text === 'age')).toBe(true)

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
  expect(view.findingGroups.some(g => g.mark === FINDING_GROUPS.issue.mark)).toBe(true)
  expect(view.findingGroups.some(g => g.mark === FINDING_GROUPS.opportunity.mark)).toBe(true)
  expect(view.findingGroups.some(g => g.mark === '◆')).toBe(false)

  expect(view.prLines[0]?.detail).toBe('Main work · Ready to merge · Also mentioned in Helper')
  expect(view.statusError).toBe('')
})

test('single-session projection includes open dialogs, rowAgeAt, quiet/empty status, and host health signals', async () => {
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
  }
  const firstQuestion = state.ledger.items.find(i => i.kind === 'question')
  if (!firstQuestion) throw new Error('fixture missing question')
  firstQuestion.at = now - 60 * 60_000
  state.lastActions[firstQuestion.id] = {
    action: 'explain',
    kind: 'talk',
    text: 'Explain',
    at: now - 2 * 60_000,
    repliedAt: now - 60_000,
    turnsStarted: state.presence.turnsStarted,
  }
  const settledItem = state.ledger.closed[0]
  if (settledItem) settledItem.at = now - 2000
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
      name: 'Main',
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
      otherMachine: { name: 'buildbox', projectFolder: '/repo', recordsLookCopies: false },
    },
    now,
    NO_HOLDS,
    NO_VIEW_PREFERENCES,
  )

  const snap = projected.snapshot
  const dialogAsk = snap.asks.find(a => a.id.startsWith('dialog:permission:'))
  expect(dialogAsk?.title).toBe('Allow npm test?')
  expect(dialogAsk?.context).toBe("Allow or deny it in Claude's dialog.")
  expect(dialogAsk?.age).toBe('')

  const explainedRow = snap.asks.find(a => a.id === firstQuestion.id)
  expect(explainedRow?.age).toBe('2m')
  expect(explainedRow?.shownActions.some(a => a.reason === STOPPED_WARNING)).toBe(true)

  const settledRows = snap.asks.filter(a => a.state === 'settled')
  for (const row of settledRows) expect(row.age).toBe('')

  expect(snap.banners.some(b => b.id === 'hooks-trust' && b.title.includes('Codex stopped'))).toBe(true)
  expect(HOOKS_TRUST_TEXT.modified).toContain('Codex stopped')
  expect(snap.banners.some(b => b.id === 'trimmed')).toBe(true)
  expect(snap.fresh).toBe(false)
  expect(snap.statusError).toBe('Not updated in 25m')
  expect(snap.prLines.some(l => l.feedback.includes(STOPPED_WARNING))).toBe(true)
  expect(snap.prLines.find(l => l.id === 'pr:order')?.feedback).toContain(STOPPED_WARNING)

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

test('dialog asks keep context, never inherit lastReplyAt, and hide unknown age in Exact', () => {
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

  expect(summary.asks).toHaveLength(1)
  expect(summary.asks[0]?.at).toBe(0)
  expect(summary.asks[0]?.context).toBe("Allow or deny it in Claude's dialog.")

  const exactScoped = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [summary], now })
  expect(exactScoped.view.asks[0]?.age).toBe('')
  expect(exactScoped.view.asks[0]?.detail).toBe("Allow or deny it in Claude's dialog.")
})

test('helpView returns Inbox version on scopes and contracts wire Help, Status options, and mark sizing', async () => {
  const scopeHelp = await helpView(SCOPE_ALL_ID)
  expect(scopeHelp.version).toContain('Inbox v')

  const [markGlyph, inboxRows, helpPane, statusRow, inboxHeader] = await Promise.all([
    readFile(resolve(import.meta.dir, '../mark-glyph.contract'), 'utf8'),
    readFile(resolve(import.meta.dir, '../inbox-rows.contract'), 'utf8'),
    readFile(resolve(import.meta.dir, '../help-pane.contract'), 'utf8'),
    readFile(resolve(import.meta.dir, '../status-row.contract'), 'utf8'),
    readFile(resolve(import.meta.dir, '../inbox-header.contract'), 'utf8'),
  ])
  expect(markGlyph).toContain('mark == "?" or mark == "!" ? 16')
  expect(inboxRows).toContain('r.row.mark == "?" or r.row.mark == "!" ? 2')
  expect(helpPane).toContain('wideWeb: bool')
  expect(helpPane).toContain('if wideWeb')
  expect(helpPane).toContain('All sessions')
  expect(statusRow).toContain('optionsOpen=optionsShown.includes(panel.id)')
  expect(inboxHeader).toContain('b.id != "update-failed" or (tab != "prs" and tab != "status")')
})
