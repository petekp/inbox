import { describe, expect, test } from 'bun:test'
import { sessionKeyOf, type SessionSummary } from '../../core/domain/session-tree'
import { pressFile } from '../../core/remote/herdr-press-file'
import { REMOTE_ACTIONS } from '../../core/remote/remote-actions'
import { sessionSummaryOf } from '../../core/remote/summary'
import { remoteViewerReceipts, updateRemoteViewer } from '../../core/runtime/remote-viewers'
import { WAITS_ON_YOU_MARK } from '../../core/view/help'
import { DOT } from '../../core/view/rows'
import { emptySession } from '../../core/view/session-files'
import { sessionView } from '../../core/view/session-view'
import { NO_HOLDS, SETTLED_MS } from '../../core/view/timing'
import { contrastRatio } from '../../core/view/tones'
import type { ViewerLeases } from '../../types'
import type { Result } from '../app.contract'
import { NO_VIEW_PREFERENCES } from '../bridge/collapse-view'
import { projectInbox } from '../bridge/inbox-projection'
import { projectPrs } from '../bridge/pr-view'
import { toneColor } from '../bridge/row-view'
import { projectScopedSnapshot } from '../bridge/scoped-view'
import { projectStatus } from '../bridge/status-view'
import { fixtureSession } from '../tools/fixture-state'
import { buildForma } from '../tools/prepare-client'
import { advanceSelection } from '../tools/selection-rules'
import { SCOPE_ALL_ID } from '../view-limits'

const binding = {
  source: 'demo' as const,
  socket: '/fixture/core.sock',
  appHome: '/fixture/app',
  session: 's-parity-b',
  terminal: 't1',
}

function makeSummary(over: Partial<SessionSummary> & { sessionId: string; name: string }): SessionSummary {
  const host = over.host ?? 'local'
  return {
    format: 1,
    sessionKey: over.sessionKey ?? sessionKeyOf('herdr', host, over.sessionId),
    provider: 'herdr',
    client: 'claude-code',
    host,
    project: 'inbox',
    agent: 'Claude',
    role: 'standalone',
    explicitParentKey: null,
    nativeParentKey: null,
    state: 'waiting',
    writtenAt: 1_700_000_000_000,
    pid: null,
    goal: null,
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
    capabilities: { canFocus: false, remoteActions: ['answer', 'type', 'dismiss', 'resume'] },
    ...over,
  }
}

describe('Parity PR B', () => {
  test('Item 1: a row its heading does not name says where it came from in source, and not in context', () => {
    const now = 1_700_000_000_000
    const api = makeSummary({
      sessionId: 's-api',
      name: '✳ API Server · Claude',
      host: 'build-box',
      goal: 'Ship schema v4',
      isStopped: true,
      stopReason: 'Rate limit reached',
      counts: { needsYou: 2, findings: 0, prs: 0 },
      asks: [
        {
          id: 'dialog:permission',
          kind: 'permission',
          title: 'Allow npm test?',
          context: "Allow or deny it in Claude's dialog.",
          options: [],
          rec: null,
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: now - 15 * 60_000,
          holdsUp: [],
          actions: [],
        },
        {
          id: 'session',
          kind: 'stop',
          title: 'Stopped: Rate limit reached',
          context: null,
          options: [],
          rec: null,
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: now - 5 * 60_000,
          holdsUp: [],
          actions: ['Resume'],
        },
      ],
    })
    const localSolo = makeSummary({
      sessionId: 's-solo',
      name: 'Solo Work',
      counts: { needsYou: 1, findings: 1, prs: 0 },
      asks: [
        {
          id: 'i1',
          kind: 'question',
          title: 'Keep default timeout?',
          context: null,
          options: ['Yes', 'No'],
          rec: 'Yes',
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: now - 20 * 60_000,
          holdsUp: [],
          actions: ['Yes', 'No'],
        },
      ],
      findings: [
        {
          id: 'f1',
          kind: 'issue',
          title: 'Unused timeout constant',
          detail: null,
          path: null,
          at: now - 10 * 60_000,
        },
      ],
    })
    const { view } = projectScopedSnapshot({
      scopeId: SCOPE_ALL_ID,
      summaries: [api, localSolo],
      localHost: 'local',
      now,
    })

    const permRow = view.asks.find(row => row.title === 'Allow npm test?')
    const stopRow = view.asks.find(row => row.title === 'API Server')
    const soloAsk = view.asks.find(row => row.title === 'Keep default timeout?')
    const soloFinding = view.findings.find(row => row.title === 'Unused timeout constant')

    expect([permRow?.fromName, permRow?.fromOrigin]).toEqual(['API Server', `${DOT}build-box`])
    expect(permRow?.context).toBe('')
    expect([stopRow?.holdsUpParts.map(part => part.text).join(''), stopRow?.fromName, stopRow?.fromOrigin]).toEqual([
      'Stopped: Rate limit reached',
      '',
      `${DOT}build-box`,
    ])
    expect([soloAsk?.fromName, soloAsk?.fromOrigin]).toEqual(['', ''])
    expect([soloFinding?.fromName, soloFinding?.fromOrigin]).toEqual(['', ''])
  })

  test('Item 2 (PARITY 9): held reply rows yield to newly arrived asks and distinguish open empty reply from drafted text', () => {
    const now = 1_700_000_000_000
    const place = {
      id: 'k1',
      name: 'Session',
      tab: 'asks',
      asksExpanded: 'i1',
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
    const prior = {
      session: 'k1',
      signature: 's1',
      asks: 'i1',
      finds: '',
      prs: '',
      askIds: ['i1'],
      findIds: [],
      prIds: [],
      askIndex: 0,
      findIndex: 0,
      prIndex: 0,
    }
    const baseInbox = { key: 'k1', findings: [], prLines: [] }
    const heldInbox = {
      ...baseInbox,
      asks: [
        { id: 'i1', waiting: false, state: 'held' },
        { id: 'i2', waiting: true, state: 'open' },
      ],
    } as unknown as Result<'loadInbox'>
    expect(advanceSelection(['s2', heldInbox, place, prior]).asks).toBe('i2')
    expect(advanceSelection(['s2', heldInbox, { ...place, reply: 'k1:i1' }, prior]).asks).toBe('i1')
    expect(advanceSelection(['s2', heldInbox, { ...place, reply: 'k1:i99' }, prior]).asks).toBe('i2')

    const handedOffInbox = {
      ...baseInbox,
      asks: [
        { id: 'i1', waiting: false, state: 'handedOff' },
        { id: 'i2', waiting: true, state: 'open' },
      ],
    } as unknown as Result<'loadInbox'>
    expect(advanceSelection(['s2', handedOffInbox, { ...place, reply: 'k1:i1' }, prior]).asks).toBe('i1')

    const openInbox = {
      ...baseInbox,
      asks: [
        { id: 'i1', waiting: true, state: 'open' },
        { id: 'i2', waiting: true, state: 'open' },
      ],
    } as unknown as Result<'loadInbox'>
    expect(advanceSelection(['s2', openInbox, place, prior]).asks).toBe('i1')

    const asksOf = (...waits: [string, boolean][]) =>
      ({
        ...baseInbox,
        asks: waits.map(([id, waiting]) => ({ id, waiting, state: 'open' })),
      }) as unknown as Result<'loadInbox'>
    const three = { ...prior, askIds: ['i1', 'i2', 'i3'] }
    expect(advanceSelection(['s2', asksOf(['i2', false], ['i3', true]), place, three]).asks).toBe('i3')
    const none = advanceSelection(['s2', asksOf(['i2', false], ['i3', false]), place, three])
    expect(none.asks).toBe('')
    const rewritten = asksOf(['i2', false], ['i3', true])
    expect(advanceSelection(['s3', rewritten, { ...place, asksExpanded: '' }, none]).asks).toBe('i3')

    const failed = asksOf(['i2', false])
    const failedRow = failed.asks[0]
    if (!failedRow) throw new Error('expected a row')
    failedRow.feedbackTone = 'error'
    const unopened = { ...place, asksExpanded: '' }
    expect(advanceSelection(['s3', failed, unopened, { ...none, askIds: [] }]).asks).toBe('i2')
    expect(advanceSelection(['s3', failed, unopened, none]).asks).toBe('')

    const viewerUpdate = {
      format: 2,
      kind: 'viewer',
      id: 'viewer-parity-b-1234',
      session: 's-1',
      generation: 1,
      sequence: 1,
      issuedAt: now,
      active: true,
      tab: 'needsYou',
      replies: ['i1'],
      drafted: [] as string[],
      shownRows: [],
      listActive: true,
    }
    const parsedEmpty = pressFile(JSON.stringify(viewerUpdate))
    expect(parsedEmpty.ok).toBe(true)
    let leases: ViewerLeases = {}
    if (parsedEmpty.ok && parsedEmpty.file.format === 2 && parsedEmpty.file.kind === 'viewer')
      leases = updateRemoteViewer(leases, parsedEmpty.file, now)
    const emptyReceipt = remoteViewerReceipts(leases)['viewer-parity-b-1234']
    expect(emptyReceipt?.drafted).toEqual([])

    const parsedDrafted = pressFile(JSON.stringify({ ...viewerUpdate, sequence: 2, drafted: ['i1', 'not-in-replies'] }))
    expect(parsedDrafted.ok).toBe(true)
    if (parsedDrafted.ok && parsedDrafted.file.format === 2 && parsedDrafted.file.kind === 'viewer')
      leases = updateRemoteViewer(leases, parsedDrafted.file, now + 1000)
    const draftedReceipt = remoteViewerReceipts(leases)['viewer-parity-b-1234']
    expect(draftedReceipt?.drafted).toEqual(['i1'])

    const s = structuredClone(emptySession())
    s.ledger.closed.push({
      id: 'i1',
      kind: 'question',
      ask: 'Keep old API?',
      outcome: 'answered',
      how: 'claude',
      at: now + 10_000,
      item: {
        id: 'i1',
        kind: 'question',
        label: null,
        ask: 'Keep old API?',
        options: ['Yes', 'No'],
        rec: null,
        helps: [],
        turn: 1,
        at: now - 60_000,
        from: 'record',
      },
    })
    const heldWithoutDraft = sessionView(s, now + 20_000, SETTLED_MS, {
      ...NO_HOLDS,
      replies: emptyReceipt?.replies ?? {},
      drafted: emptyReceipt?.drafted ?? [],
    })
    const heldWithDraft = sessionView(s, now + 20_000, SETTLED_MS, {
      ...NO_HOLDS,
      replies: draftedReceipt?.replies ?? {},
      drafted: draftedReceipt?.drafted ?? [],
    })
    expect(heldWithoutDraft.needsYou.questions[0]?.state).toMatchObject({ is: 'held' })
    expect(
      heldWithoutDraft.needsYou.questions[0]?.state.is === 'held'
        ? heldWithoutDraft.needsYou.questions[0].state.label
        : '',
    ).not.toContain('Your draft is kept')
    expect(
      heldWithDraft.needsYou.questions[0]?.state.is === 'held' ? heldWithDraft.needsYou.questions[0].state.label : '',
    ).toContain('Your draft is kept')
  })

  test('Item 2 (PARITY 13): the fold of more open work, and PR unlisted split', () => {
    const now = 1_700_000_000_000
    const state = fixtureSession(now)
    if (!state.ledger.overview) throw new Error('Expected overview in fixture')
    for (let i = 0; i < 6; i++) {
      state.ledger.overview.serves[`s-extra-${i}`] = 'none'
      state.ledger.overview.subjects.push({
        id: `s-extra-${i}`,
        name: `Work ${i + 1}`,
        text: 'Running task',
        status: i < 4 ? 'working' : 'waits-on-other',
        createdAt: now - (i + 2) * 10 * 60_000,
        changedAt: now - (i + 1) * 10 * 60_000,
        closedAt: null,
        into: null,
        merged: null,
        was: null,
      })
    }
    state.ledger.overview.lastLookAt = now
    const openPr = state.prViews.views['acme/visor#31']
    if (!openPr) throw new Error('Expected PR #31')
    openPr.mergeable = 'CONFLICTING'
    openPr.reviewDecision = 'CHANGES_REQUESTED'
    const view = sessionView(state, now, SETTLED_MS, NO_HOLDS)
    const status = projectStatus(view)

    const openFold = status.statusRows.find(r => r.id === 'more-open')
    expect(openFold).toMatchObject({ kind: 'work-fold', foldOpen: false })
    expect(status.statusRows.some(r => r.id === 's-extra-0')).toBe(false)
    const unfolded = projectStatus(view, { folds: ['more-open'] })
    expect(unfolded.statusRows.find(r => r.id === 'more-open')?.foldOpen).toBe(true)
    expect(unfolded.statusRows.some(r => r.id === 's-extra-5')).toBe(true)

    const pr = projectPrs(view, state.prViews, 'Claude', now)
    const block = pr.prLines.find(l => l.id === 'pr:acme/visor#31')
    expect(block?.detail).toBe('Blocked')
    expect(block?.unlisted).toContain('conflicts with main')
    expect(block?.unlisted).toContain('changes requested')
  })

  test('Item 3: scoped Quiet fold uses quiet-fold', () => {
    const now = 1_700_000_000_000
    const active = makeSummary({ sessionId: 's-act', name: 'Active', state: 'running', writtenAt: now })
    const quiet = makeSummary({ sessionId: 's-quiet', name: 'Quiet', state: 'idle', writtenAt: now - 60_000 })
    const { view } = projectScopedSnapshot({ scopeId: SCOPE_ALL_ID, summaries: [active, quiet], now })
    const fold = view.statusRows.find(r => r.id === 'scoped-quiet')
    expect(fold?.kind).toBe('quiet-fold')
  })

  test('Item 4: light and dark app.forma text tokens meet 4.5:1 contrast over bg, rail, and selected surfaces', () => {
    const forma = buildForma()
    const tokens = new Map<string, { light: string; dark: string }>()
    for (const line of forma.split('\n')) {
      const match = /^\s+([\w.-]+)\s*=\s*light-dark\((#[0-9a-f]{6}),\s*(#[0-9a-f]{6})\)$/.exec(line)
      if (match && match[1] && match[2] && match[3]) tokens.set(match[1], { light: match[2], dark: match[3] })
    }
    const bg = tokens.get('surface.bg')
    const rail = tokens.get('surface.rail')
    const selected = tokens.get('surface.selected')
    if (!bg || !rail || !selected) throw new Error('Missing surface tokens in buildForma()')

    for (const name of [
      'ink.primary',
      'ink.supporting',
      'ink.muted',
      'ink.faint',
      'ink.age',
      'secondary-label',
      'AccentColor',
    ]) {
      const token = tokens.get(name)
      if (!token) throw new Error(`Missing token ${name} in buildForma()`)
      expect(contrastRatio(token.light, bg.light)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token.light, rail.light)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token.light, selected.light)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token.dark, bg.dark)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token.dark, rail.dark)).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token.dark, selected.dark)).toBeGreaterThanOrEqual(4.5)
    }
  })

  test('Item 5: permission request uses orange diamond across single-session, scoped Asks, and scoped Status, while stops stay red and tasks purple', async () => {
    const now = 1_700_000_000_000
    const s = structuredClone(emptySession())
    const single = await projectInbox(
      binding,
      s,
      {
        sessionId: binding.session,
        published: s,
        agent: 'Claude',
        signInHost: 'claude-code',
        name: 'Perm session',
        connected: true,
        waiting: true,
        writtenAt: now,
        fetching: false,
        reliable: true,
        canPublish: true,
        durable: true,
        actions: REMOTE_ACTIONS,
        openDialog: { kind: 'permission', text: 'npm test' },
      },
      now,
      NO_HOLDS,
      NO_VIEW_PREFERENCES,
    )
    const singlePerm = single.snapshot.asks.find(row => row.title === 'Allow npm test?')
    expect(singlePerm?.mark).toBe(WAITS_ON_YOU_MARK.mark)
    expect(singlePerm?.markTone).toBe(WAITS_ON_YOU_MARK.tone)
    expect(singlePerm?.markColor).toBe(toneColor('needsYou'))

    const permView = sessionView(s, now, SETTLED_MS, NO_HOLDS)
    const permSummary = sessionSummaryOf({
      sessionKey: sessionKeyOf('herdr', 'local', 's-perm'),
      sessionId: 's-perm',
      provider: 'herdr',
      client: 'claude-code',
      host: 'local',
      name: 'Perm session',
      project: '/repo',
      agent: 'Claude',
      writtenAt: now,
      session: s,
      view: permView,
      openDialog: { kind: 'permission', text: 'npm test' },
      remoteActions: ['resume'],
    })
    const stoppedAndTask = makeSummary({
      sessionId: 's-mix',
      name: 'Mixed session',
      isStopped: true,
      stopReason: 'API overloaded',
      counts: { needsYou: 2, findings: 0, prs: 0 },
      asks: [
        {
          id: 'session',
          kind: 'stop',
          title: 'Stopped: API overloaded',
          context: null,
          options: [],
          rec: null,
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: now - 30_000,
          holdsUp: [],
          actions: ['Resume'],
        },
        {
          id: 'i2',
          kind: 'task',
          title: 'Sign the release tag',
          context: null,
          options: [],
          rec: null,
          recReason: null,
          isDesignChoice: false,
          desktopOnly: false,
          at: now - 20_000,
          holdsUp: [],
          actions: ['Done'],
        },
      ],
    })
    const { view: scoped } = projectScopedSnapshot({
      scopeId: SCOPE_ALL_ID,
      summaries: [permSummary, stoppedAndTask],
      now,
    })

    const scopedPermAsk = scoped.asks.find(r => r.title === 'Allow npm test?')
    const scopedStopAsk = scoped.asks.find(r => r.title === 'Mixed session')
    const scopedTaskAsk = scoped.asks.find(r => r.title === 'Sign the release tag')
    expect(scopedPermAsk?.mark).toBe('◆')
    expect(scopedPermAsk?.markTone).toBe('needsYou')
    expect(scopedPermAsk?.markColor).toBe(toneColor('needsYou'))
    expect(scopedStopAsk?.mark).toBe('!')
    expect(scopedStopAsk?.markTone).toBe('error')
    expect(scopedStopAsk?.markColor).toBe(toneColor('error'))
    expect(scopedTaskAsk?.mark).toBe('□')
    expect(scopedTaskAsk?.markTone).toBe('tasks')

    const statusPerm = scoped.statusRows.find(r => r.kind === 'ask' && r.title === 'Allow npm test?')
    const statusStop = scoped.statusRows.find(r => r.kind === 'ask' && r.title === 'Mixed session')
    const statusTask = scoped.statusRows.find(r => r.kind === 'ask' && r.title === 'Sign the release tag')
    expect(statusPerm?.mark).toBe('◆')
    expect(statusPerm?.color).toBe(toneColor('needsYou'))
    expect(statusStop?.mark).toBe('!')
    expect(statusStop?.detail).toBe('Stopped: API overloaded')
    expect(statusStop?.color).toBe(toneColor('error'))
    expect(statusTask?.mark).toBe('□')
    expect(statusTask?.color).toBe(toneColor('tasks'))
  })
})
