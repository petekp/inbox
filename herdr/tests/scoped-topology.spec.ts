import { sessionKeyOf } from '../../core/domain/session-tree'
import type { RowBlock } from '../src/blocks'
import { drawAllScreen } from '../src/draw-all'
import { expect, test } from 'bun:test'

import { buildScopedView } from '../../core/view/scoped-view'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { button } from '../src/blocks'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider } from '../src/herdr-provider'
import { ScopeController } from '../src/scope-controller'

test('HerdrProvider honors fleet.parent and regroups domain delegates under a live restarted coordinator', () => {
  const now = 10_000
  const placeOn = () => ({
    machine: null,
    io: {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    appHome: () => '/app',
    read: async () => ({ is: 'missing' as const }),
  })
  const provider = new HerdrProvider(placeOn)
  provider.syncTerminals(
    [
      {
        address: 't-old-coord',
        labels: {
          [SESSION_LABEL]: 's-old-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'zsh', shell: true },
      },
      {
        address: 't-live-coord',
        labels: {
          [SESSION_LABEL]: 's-live-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-second-coord',
        labels: {
          [SESSION_LABEL]: 's-second-coord',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-other-live',
        labels: { [SESSION_LABEL]: 's-other-live', [HOME_LABEL]: '/app' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-explicit',
        parent: 't-other-live',
        labels: { [SESSION_LABEL]: 's-explicit', [HOME_LABEL]: '/app', 'fleet.parent': 't-live-coord' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-regrouped',
        parent: 't-gone',
        labels: {
          [SESSION_LABEL]: 's-regrouped',
          [HOME_LABEL]: '/app',
          'fleet.parent': 't-gone',
          'fleet.domain': 'inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    now,
  )

  expect(provider.entryOf('herdr:local:s-explicit')?.explicitParentKey).toBe('herdr:local:s-live-coord')
  expect(provider.entryOf('herdr:local:s-regrouped')?.explicitParentKey).toBe('herdr:local:s-second-coord')
  expect(provider.entryOf('herdr:local:s-second-coord')?.explicitParentKey).toBeNull()
})

test('HerdrProvider handles meta-coordinator roles, no cross-machine fleet.domain fallback, and Asks lineage', async () => {
  const now = 20_000
  const placeOn = (machine: string | null) => ({
    machine,
    io: {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    appHome: () => '/app',
    read: async () => ({ is: 'missing' as const }),
  })
  const provider = new HerdrProvider(placeOn)
  provider.syncTerminals(
    [
      {
        address: 't-meta',
        labels: {
          [SESSION_LABEL]: 's-meta',
          [HOME_LABEL]: '/app',
          'inbox.role': 'meta-coordinator',
          'inbox.title': 'Meta',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-dom',
        labels: {
          [SESSION_LABEL]: 's-dom',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'inbox',
          'fleet.parent': 't-meta',
          'inbox.title': 'Inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 'm2/t-worker',
        labels: {
          [SESSION_LABEL]: 's-worker',
          [HOME_LABEL]: '/app',
          'fleet.domain': 'inbox',
          'inbox.title': 'Worker',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 'm1/t-ambig-a',
        labels: {
          [SESSION_LABEL]: 's-amb-a',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'dup',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 'm2/t-ambig-b',
        labels: {
          [SESSION_LABEL]: 's-amb-b',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.domain': 'dup',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 'm3/t-dup-worker',
        labels: { [SESSION_LABEL]: 's-dup-w', [HOME_LABEL]: '/app', 'fleet.domain': 'dup' },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    now,
  )

  expect(provider.entryOf('herdr:local:s-meta')?.role).toBe('coordinator')
  expect(provider.entryOf('herdr:local:s-dom')?.explicitParentKey).toBe('herdr:local:s-meta')
  expect(provider.entryOf('herdr:m2:s-worker')?.explicitParentKey).toBeNull()
  // Ambiguous cross-machine fleet.domain=dup does NOT guess a parent
  expect(provider.entryOf('herdr:m3:s-dup-w')?.explicitParentKey).toBeNull()

  const meta = { ...provider.entryOf('herdr:local:s-meta')!.summary, state: 'idle' as const }
  const dom = { ...provider.entryOf('herdr:local:s-dom')!.summary, state: 'idle' as const }
  const workerSummary = {
    ...provider.entryOf('herdr:m2:s-worker')!.summary,
    explicitParentKey: dom.sessionKey,
    state: 'waiting' as const,
    asks: [
      {
        id: 'q1',
        kind: 'question' as const,
        title: 'Proceed?',
        context: null,
        options: ['Yes'],
        rec: 'Yes',
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: 100,
        holdsUp: [],
        actions: ['Yes'],
      },
    ],
  }
  const view = buildScopedView({
    summaries: [meta, dom, workerSummary],
    scope: { kind: 'fleet', rootKey: meta.sessionKey },
  })
  const drawn = drawScopedScreen({
    view,
    tab: 'needsYou',
    selectedKey: null,
    now,
    lookup: k => provider.entryOf(k),
  })
  const row = drawn.blocks.find(b => b.kind === 'row')
  expect(row?.kind === 'row' ? row.source : null).toBe('Worker')
  expect(row?.kind === 'row' ? row.body.map(l => l.text) : []).toContain('m2')
})

test('Herdr scoped Help button toggles help, open-ended asks offer Go to session, and Findings show ancestor lineage', () => {
  const now = 25_000
  const placeOn = (machine: string | null) => ({
    machine,
    io: {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    appHome: () => '/app',
    read: async () => ({ is: 'missing' as const }),
  })
  const noopCx = {
    notify() {},
    sleep: async () => undefined,
    spawn: () => undefined,
    timer: { every: () => undefined, after: () => ({ cancel() {} }) },
  }

  const controller = new ScopeController(placeOn)
  controller.init({ scope: 'all' }, true, () => true, noopCx)
  expect(controller.isHelpShown).toBe(false)
  controller.handleButton(button('help', 'Help', 'quiet', { is: 'view', change: { toggleHelp: true } }), noopCx)
  expect(controller.isHelpShown).toBe(true)

  const provider = controller.provider
  provider.syncTerminals(
    [
      {
        address: 't-meta',
        labels: { [SESSION_LABEL]: 's-meta', [HOME_LABEL]: '/app', 'fleet.role': 'coordinator', 'inbox.title': 'Meta' },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-dom',
        labels: {
          [SESSION_LABEL]: 's-dom',
          [HOME_LABEL]: '/app',
          'fleet.role': 'coordinator',
          'fleet.parent': 't-meta',
          'inbox.title': 'Inbox',
        },
        program: { name: 'Claude Code', shell: false },
      },
      {
        address: 't-wrk',
        labels: {
          [SESSION_LABEL]: 's-wrk',
          [HOME_LABEL]: '/app',
          'fleet.parent': 't-dom',
          'inbox.title': 'Worker',
        },
        program: { name: 'Claude Code', shell: false },
      },
    ],
    now,
  )

  const meta = { ...provider.entryOf('herdr:local:s-meta')!.summary, state: 'idle' as const }
  const dom = { ...provider.entryOf('herdr:local:s-dom')!.summary, state: 'idle' as const }
  const wrk = {
    ...provider.entryOf('herdr:local:s-wrk')!.summary,
    state: 'waiting' as const,
    asks: [
      {
        id: 'q-open',
        kind: 'question' as const,
        title: 'How should we name the release?',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: 100,
        holdsUp: [],
        actions: [],
      },
    ],
    findings: [
      {
        id: 'f1',
        kind: 'issue' as const,
        title: 'Missing lineage on Findings',
        detail: 'Observed during tree audit.',
        path: null,
        at: 150,
      },
    ],
    prs: [
      {
        ref: 'github.com/acme/app#7',
        url: 'https://github.com/acme/app/pull/7',
        number: 7,
        title: 'Name the release',
        status: 'Needs review',
        tone: 'notice' as const,
        isBranchOwner: true,
        updatedAt: 150,
        actions: [],
        headSha: 'a1',
      },
      {
        ref: 'github.com/acme/app#8',
        url: 'https://github.com/acme/app/pull/8',
        number: 8,
        title: 'Tidy the release notes',
        status: 'Needs review',
        tone: 'notice' as const,
        isBranchOwner: false,
        updatedAt: 150,
        actions: [],
        headSha: 'a2',
      },
      {
        ref: 'a b/g!1',
        number: 1,
        title: 'A merge request with no page',
        status: 'Needs review',
        tone: 'notice' as const,
        isBranchOwner: false,
        updatedAt: 150,
        actions: [],
        headSha: 'a3',
      },
    ],
  }

  const view = buildScopedView({ summaries: [meta, dom, wrk], scope: { kind: 'fleet', rootKey: meta.sessionKey } })
  const askKey = view.asks[0]!.key

  const asksDraw = drawScopedScreen({
    view,
    tab: 'needsYou',
    selectedKey: null,
    now,
    lookup: k => provider.entryOf(k),
  })
  const askRow = asksDraw.blocks.find(b => b.kind === 'row')
  expect(askRow?.kind === 'row' ? askRow.buttons.map(b => b.label) : []).toEqual(['Reply', 'Go to session', 'Dismiss'])
  const askFocusBtn = askRow?.kind === 'row' ? askRow.buttons.find(b => b.label === 'Go to session') : undefined
  expect(asksDraw.actions.get(askFocusBtn?.id ?? '')?.focusTerminal).toBe('t-wrk')

  const closedStatusDraw = drawScopedScreen({
    view,
    tab: 'overview',
    selectedKey: null,
    now,
    lookup: k => provider.entryOf(k),
  })
  const closedStatusAsk = closedStatusDraw.blocks.find(b => b.id === `scoped:${askKey}`)
  expect(closedStatusAsk?.kind === 'row' ? [closedStatusAsk.isSelectable, closedStatusAsk.buttons.length] : []).toEqual(
    [true, 0],
  )
  expect(closedStatusDraw.selectedKey).toBeNull()

  const statusDraw = drawScopedScreen({
    view,
    tab: 'overview',
    selectedKey: `scoped:${askKey}`,
    now,
    lookup: k => provider.entryOf(k),
  })
  const statusAsk = statusDraw.blocks.find(b => b.id === `scoped:${askKey}`)
  expect(statusAsk?.kind === 'row' ? statusAsk.buttons.map(b => b.label) : []).toEqual([
    'Reply',
    'Go to session',
    'Dismiss',
  ])

  const findsDraw = drawScopedScreen({
    view,
    tab: 'findings',
    selectedKey: null,
    now,
    lookup: k => provider.entryOf(k),
  })
  const findRow = findsDraw.blocks.find(b => b.kind === 'row')
  expect(findRow?.kind === 'row' ? findRow.source : null).toBe('Worker')
  expect(findRow?.kind === 'row' ? findRow.body.map(l => l.text) : []).toEqual(['Observed during tree audit.'])
  expect(findRow?.kind === 'row' ? findRow.buttons.map(b => [b.label, b.hotkey ?? null]) : []).toEqual([
    ['Fix', 'a'],
    ['Reply', 't'],
    ['Go to session', null],
    ['Dismiss', 'x'],
  ])

  const prsDraw = drawScopedScreen({ view, tab: 'prs', selectedKey: null, now, lookup: k => provider.entryOf(k) })
  const prButtonsOf = (title: string) => {
    const block = prsDraw.blocks.find(b => b.kind === 'pr' && b.title === title)
    return block?.kind === 'pr' ? block.buttons.map(b => [b.label, b.hotkey ?? null]) : []
  }
  expect(prButtonsOf('Name the release')).toEqual([['Open PR', null]])
  expect(prButtonsOf('Tidy the release notes')).toEqual([
    ['Open PR', null],
    ['Dismiss', null],
  ])
  expect(prButtonsOf('A merge request with no page')).toEqual([['Dismiss', null]])
})

test('HerdrProvider reads a bare parent label of a connected machine terminal as that machine’s terminal, else one on the machine of its Herdr parent, and the parent Herdr gives as this core names it', () => {
  const now = 30_000
  const placeOn = (machine: string | null) => ({
    machine,
    io: {
      now: () => now,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
    appHome: () => '/app',
    read: async () => ({ is: 'missing' as const }),
  })
  const provider = new HerdrProvider(placeOn)
  const session = (address: string, sessionId: string, more: object = {}) => ({
    address,
    labels: { [SESSION_LABEL]: sessionId, [HOME_LABEL]: '/app' },
    program: { name: 'Claude Code', shell: false },
    ...more,
  })
  provider.syncTerminals(
    [
      session('t9', 's-here'),
      session('m2/t9', 's-there'),
      session('m2/t4', 's-started-here', { parent: 't9' }),
      session('m2/t5', 's-labelled', {
        labels: { [SESSION_LABEL]: 's-labelled', [HOME_LABEL]: '/app', 'inbox.parent': 't9' },
      }),
      session('t1x', 's-only-here'),
      session('m2/t6', 's-started-by-here', {
        parent: 't9',
        labels: { [SESSION_LABEL]: 's-started-by-here', [HOME_LABEL]: '/app', 'inbox.parent': 't1x' },
      }),
      session('m2/t7', 's-unstarted', {
        labels: { [SESSION_LABEL]: 's-unstarted', [HOME_LABEL]: '/app', 'inbox.parent': 't1x' },
      }),
    ],
    now,
  )

  expect(provider.entryOf('herdr:m2:s-started-here')?.nativeParentKey).toBe('herdr:local:s-here')
  expect(provider.entryOf('herdr:m2:s-labelled')?.explicitParentKey).toBe('herdr:m2:s-there')
  expect(provider.entryOf('herdr:m2:s-started-by-here')?.explicitParentKey).toBe('herdr:local:s-only-here')
  expect(provider.entryOf('herdr:m2:s-unstarted')?.explicitParentKey).toBeNull()
})

test('Herdr scoped rows name their session once, beside the age, and truncate a long one', async () => {
  const now = 50_000
  const metaKey = sessionKeyOf('herdr', 'local', 's-meta')
  const domKey = sessionKeyOf('herdr', 'local', 's-dom')
  const wrkKey = sessionKeyOf('herdr', 'local', 's-wrk')
  const base = {
    format: 1 as const,
    provider: 'herdr',
    client: 'claude-code',
    host: 'local',
    project: '/app',
    agent: 'Claude',
    state: 'waiting' as const,
    writtenAt: now,
    pid: 1,
    goal: null,
    head: null,
    isTurnRunning: false,
    isStopped: false,
    stopReason: null,
    asks: [],
    findings: [],
    prs: [],
    delegates: [],
    unreachableSince: null,
    unreachableWhy: null,
    capabilities: { canFocus: false, remoteActions: [] },
    nativeParentKey: null,
  }
  const askItem = (id: string, title: string, at: number) => ({
    id,
    kind: 'question' as const,
    title,
    context: null,
    options: ['Yes'],
    rec: 'Yes',
    recReason: null,
    isDesignChoice: false,
    desktopOnly: false,
    at,
    holdsUp: [],
    actions: ['Yes'],
  })
  const summaries = [
    {
      ...base,
      sessionKey: metaKey,
      sessionId: 's-meta',
      name: 'Meta Coord',
      role: 'coordinator' as const,
      explicitParentKey: null,
      counts: { needsYou: 0, findings: 0, prs: 0 },
    },
    {
      ...base,
      sessionKey: domKey,
      sessionId: 's-dom',
      name: 'Catalog',
      role: 'coordinator' as const,
      explicitParentKey: metaKey,
      counts: { needsYou: 1, findings: 0, prs: 0 },
      asks: [askItem('q-dom', 'Single hop ask?', now - 10_000)],
    },
    {
      ...base,
      sessionKey: wrkKey,
      sessionId: 's-wrk',
      name: 'Very Long Delegate Worker Name',
      role: 'delegate' as const,
      explicitParentKey: domKey,
      counts: { needsYou: 1, findings: 0, prs: 0 },
      asks: [askItem('q-wrk', 'Two hop ask?', now - 5_000)],
    },
  ]

  const allView = buildScopedView({ summaries, scope: { kind: 'all' } })
  const domAskId = `scoped:${domKey}/q-dom`
  const domDraw = drawScopedScreen({
    view: allView,
    tab: 'needsYou',
    selectedKey: domAskId,
    now,
    lookup: () => undefined,
  })
  const domRow = domDraw.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === domAskId)
  if (!domRow) throw new Error('Missing domRow')
  expect(domRow.source).toBe('Catalog')
  expect(domRow.body.map(line => line.text)).toEqual([])

  const wrkAskId = `scoped:${wrkKey}/q-wrk`
  const wrkDraw = drawScopedScreen({
    view: allView,
    tab: 'needsYou',
    selectedKey: wrkAskId,
    now,
    lookup: () => undefined,
  })
  const wrkRow = wrkDraw.blocks.find((b): b is RowBlock => b.kind === 'row' && b.id === wrkAskId)
  if (!wrkRow) throw new Error('Missing wrkRow')
  expect(wrkRow.source).toBe('Catalog · Very Long Delegate Worker Name')
  expect(wrkRow.body.map(l => l.text)).toEqual([])

  const { layoutAtRest } = await import('./frames')
  const { placed } = layoutAtRest([wrkRow], {}, 320)
  const source = [...placed.keys()].find(n => n.id === `source ${wrkRow.id}`)
  const age = [...placed.keys()].find(n => n.id === `age ${wrkRow.id}`)
  expect(source?.text).toBe('Catalog · Very Long Delegate Worker Name')
  expect(source?.style.isTruncated).toBe(true)
  expect(source?.style.maxW).toBeLessThanOrEqual(320 / 3)
  expect(age?.style.isTruncated).not.toBe(true)
  expect(age?.text?.trim()).toBe(`· ${wrkRow.age}`)

  const quietDomKey = sessionKeyOf('herdr', 'local', 's-quiet-dom')
  const fleetView = buildScopedView({
    summaries: [
      ...summaries,
      {
        ...base,
        sessionKey: quietDomKey,
        sessionId: 's-quiet-dom',
        name: 'Quiet Coord',
        role: 'coordinator' as const,
        explicitParentKey: metaKey,
        state: 'idle',
        head: null,
        goal: null,
        counts: { needsYou: 0, findings: 0, prs: 0 },
      },
    ],
    scope: { kind: 'fleet', rootKey: metaKey },
  })
  const fleetDraw = drawAllScreen({
    view: fleetView,
    pageTitle: 'Meta Coord',
    selectedKey: null,
    expandedFolds: new Set(),
    now,
    lookup: () => undefined,
  })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${metaKey}`)).toBe(false)
  expect(fleetDraw.blocks.find(b => b.id === 'all-active')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${domKey}`)).toMatchObject({ depth: 0 })
  expect(fleetDraw.blocks.find(b => b.id === `scoped-node ${wrkKey}`)).toMatchObject({ depth: 1 })
  expect(fleetDraw.blocks.find(b => b.id === 'scoped-quiet')).toMatchObject({ count: 1 })
  expect(fleetDraw.blocks.some(b => b.id === `scoped-node ${quietDomKey}`)).toBe(false)
})
