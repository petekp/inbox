import { expect, spyOn, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ScopedView } from '../../core/view/scoped-view'
import { drawAllScreen } from '../src/draw-all'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider } from '../src/herdr-provider'
import { NOW, demoEnvelopeText } from './fixtures'
import { allOf, focusTerminal, openPanel, sessionFiles, setExtraTerminals } from './gpui-stand-in'

const CLAUDE_CODE = { program: { name: 'Claude Code', shell: false }, state: 'live', report: { app: 'claude-code' } }

function element(root: Parameters<typeof allOf>[0], id: string) {
  const found = allOf(root).find(n => n.id === id)
  if (!found) throw new Error('Missing ' + id)
  return found
}

test('Footer holds Group, All, and Help cleanly; Group scopes to focused subtree without unrelated projects', async () => {
  const panel = await openPanel()

  const singleRoot = panel.paint()
  const singleFooter = element(singleRoot, 'inbox-footer')
  expect(singleFooter).toBeDefined()
  expect(allOf(singleFooter).find(n => n.id === 'help')).toBeDefined()
  expect(allOf(singleRoot).find(n => n.id === 'tab session')).toBeUndefined()
  expect(allOf(singleRoot).find(n => n.id === 'tab group')).toBeUndefined()
  expect(allOf(singleRoot).find(n => n.id === 'tab all')).toBeUndefined()
  expect(allOf(singleRoot).find(n => n.id === 'tab-divider')).toBeUndefined()

  setExtraTerminals([
    {
      address: 't3',
      labels: { [SESSION_LABEL]: 's-unrelated', 'inbox.title': 'Other project' },
      ...CLAUDE_CODE,
    },
  ])
  const multiRoot = panel.paint()
  const multiFooter = element(multiRoot, 'inbox-footer')
  expect(allOf(multiFooter).find(n => n.id === 'tab session')).toBeUndefined()
  expect(allOf(multiFooter).find(n => n.id === 'tab group')).toBeUndefined()
  expect(allOf(multiFooter).find(n => n.id === 'tab all')).toBeUndefined()
  expect(allOf(multiFooter).find(n => n.id === 'help')).toBeDefined()

  setExtraTerminals([
    {
      address: 't4',
      parent: 't1',
      labels: { [SESSION_LABEL]: 's-worker', 'fleet.domain': 'demo', 'fleet.task': 'fix', 'inbox.title': 'Delegate' },
      ...CLAUDE_CODE,
    },
    {
      address: 't3',
      labels: { [SESSION_LABEL]: 's-unrelated', 'inbox.title': 'Other project' },
      ...CLAUDE_CODE,
    },
  ])
  const delegateOnlyFooter = element(panel.paint(), 'inbox-footer')
  expect(allOf(delegateOnlyFooter).find(n => n.id === 'tab session')).toBeUndefined()
  expect(allOf(delegateOnlyFooter).find(n => n.id === 'tab group')).toBeUndefined()
  expect(allOf(delegateOnlyFooter).find(n => n.id === 'tab all')).toBeUndefined()
  focusTerminal('t4')
  const delegateSubFooter = element(panel.paint(), 'inbox-footer')
  expect(allOf(delegateSubFooter).find(n => n.id === 'ancestor herdr:local:s1')).toBeDefined()
  focusTerminal('t1')
  panel.paint()
  await panel.settle()

  setExtraTerminals([
    {
      address: 't4',
      labels: { [SESSION_LABEL]: 's-labelled', 'inbox.parent': 't1', 'inbox.title': 'Labelled' },
      ...CLAUDE_CODE,
    },
    {
      address: 't3',
      labels: { [SESSION_LABEL]: 's-unrelated', 'inbox.title': 'Other project' },
      ...CLAUDE_CODE,
    },
  ])
  expect(allOf(element(panel.paint(), 'inbox-footer')).find(n => n.id === 'tab group')).toBeUndefined()

  setExtraTerminals([
    {
      address: 't4',
      labels: {
        [SESSION_LABEL]: 's-child-coord',
        'fleet.parent': 't1',
        'fleet.role': 'coordinator',
        'inbox.title': 'Child Coord',
      },
      ...CLAUDE_CODE,
    },
    {
      address: 't3',
      labels: { [SESSION_LABEL]: 's-unrelated', 'inbox.title': 'Other project' },
      ...CLAUDE_CODE,
    },
  ])
  const coordRoot = panel.paint()
  const coordFooter = element(coordRoot, 'inbox-footer')
  expect(allOf(coordFooter).find(n => n.id === 'tab session')).toBeUndefined()
  expect(allOf(coordFooter).find(n => n.id === 'tab group')).toBeDefined()
  expect(allOf(coordFooter).find(n => n.id === 'tab all')).toBeDefined()
  expect(allOf(coordRoot).find(n => n.id === 'tab overview')).toBeUndefined()
  expect(allOf(coordRoot).find(n => n.id === 'zoomed-title')).toBeDefined()
  const escapeBtn = element(coordRoot, 'this-session-escape')
  expect(escapeBtn).toBeDefined()

  const groupDraw = panel.panel.scopes.drawZoomed('t1', Date.now())
  expect(groupDraw.header?.title).toBeDefined()
  expect(groupDraw.blocks.some(b => b.id === 'scoped-node herdr:local:s-unrelated')).toBe(false)

  panel.click(element(coordRoot, 'tab all'))
  expect(panel.panel.scopes.scope).toEqual({ kind: 'all' })
  panel.press('right')
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })

  panel.click(element(panel.paint(), 'this-session-escape'))
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })
  expect(allOf(panel.paint()).find(n => n.id === 'tab overview')).toBeDefined()
  expect(allOf(element(panel.paint(), 'inbox-footer')).find(n => n.id === 'tab session')).toBeDefined()

  panel.click(element(panel.paint(), 'tab prs'))
  focusTerminal('t2')
  const msgRoot = panel.paint()
  expect(allOf(element(msgRoot, 'inbox-footer')).find(n => n.id === 'tab all')).toBeDefined()
  panel.click(element(msgRoot, 'tab all'))
  expect(panel.panel.scopes.scope).toEqual({ kind: 'all' })

  focusTerminal('t1')
  panel.click(element(panel.paint(), 'tab session'))
  await panel.settle()
  panel.click(element(panel.paint(), 'tab overview'))
  await panel.settle()
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })
  expect(panel.panel.page.ui.tab).toBe('overview')

  panel.press('5')
  expect(panel.panel.scopes.isShowingZoomed('t1', Date.now())).toBe(true)
  panel.press('right')
  expect(panel.panel.scopes.scope).toEqual({ kind: 'all' })
  panel.press('right')
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })
  panel.click(element(panel.paint(), 'this-session-escape'))
  panel.press('1')
  expect(panel.panel.page.ui.tab).toBe('overview')
  panel.press('6')
  expect(panel.panel.scopes.scope).toEqual({ kind: 'all' })
  panel.press('2')
  expect(panel.panel.scopes.scope).toEqual({ kind: 'follow' })
  expect(panel.panel.page.ui.tab).toBe('needsYou')

  setExtraTerminals([
    {
      address: 't4',
      labels: { [SESSION_LABEL]: 's-worker', 'fleet.parent': 't1', 'inbox.title': 'Worker One' },
      ...CLAUDE_CODE,
    },
    {
      address: 't5',
      labels: { [SESSION_LABEL]: 's-leaf', 'fleet.parent': 't4', 'inbox.title': 'Leaf Worker' },
      ...CLAUDE_CODE,
    },
  ])
  focusTerminal('t4')
  const subFooter = element(panel.paint(), 'inbox-footer')
  expect(allOf(subFooter).find(n => n.id === 'tab session')).toBeUndefined()
  expect(allOf(subFooter).find(n => n.id === 'tab group')).toBeUndefined()
  expect(allOf(subFooter).find(n => n.id === 'tab all')).toBeUndefined()
  const rootAncestor = element(subFooter, 'ancestor herdr:local:s1')
  expect(rootAncestor).toBeDefined()
  const focusSpy = spyOn(panel.panel, 'focusTerminal')
  panel.click(rootAncestor)
  expect(focusSpy).toHaveBeenCalledWith('t1')

  focusTerminal('t5')
  const leafFooter = element(panel.paint(), 'inbox-footer')
  const crumbNodes = allOf(leafFooter).filter(n => n.id?.startsWith('ancestor '))
  expect(crumbNodes.map(n => n.id)).toEqual(['ancestor herdr:local:s1', 'ancestor herdr:local:s-worker'])
  if (!crumbNodes[1]) throw new Error('Missing parent link')
  expect(allOf(crumbNodes[1]).some(n => n.text === 'Worker One')).toBe(true)
  panel.click(crumbNodes[1])
  expect(focusSpy).toHaveBeenCalledWith('t4')
  focusSpy.mockRestore()
  focusTerminal('t1')
  setExtraTerminals([])
})

test('drawAllScreen renders Needs you -> Active without duplicate inline asks and folds PRs, Finds, and Quiet by default', async () => {
  const now = 1_700_000_000_000
  const askRow = {
    key: 'herdr:local:active/a1',
    sessionKey: 'herdr:local:active',
    sessionName: 'Active',
    parentName: null,
    lineage: [] as string[],
    host: 'local',
    shownAgent: null,
    goal: 'Ship UI polish',
    tier: 2 as const,
    canFocus: true,
    autoExpand: false,
    ask: {
      id: 'a1',
      kind: 'question' as const,
      title: 'Keep single-page All tab?',
      options: ['Yes', 'No'],
      rec: 'Yes',
      recReason: 'Avoids nested scrolling.',
      context: null,
      at: now - 1_000,
      actions: ['Answer'],
      isDesignChoice: false,
      desktopOnly: false,
      holdsUp: [],
      rowVersion: '1',
    },
  }
  const view: ScopedView = {
    scope: { kind: 'all' },
    isMultiSession: true,
    marksChildStatusSeen: false,
    canSayNothingNeeded: false,
    unreadSessions: 0,
    degradedSources: [],
    counts: { asks: 1, findings: 1, prs: 1, sessions: 2, running: 1, waiting: 1 },
    elsewhereAsks: 0,
    status: {
      nodes: [
        {
          sessionKey: 'herdr:local:active',
          sessionName: '✳ Active coordinator session',
          shownAgent: null,
          host: 'local',
          project: null,
          depth: 0,
          isUnread: false,
          role: 'coordinator',
          state: 'running',
          goal: 'Ship UI polish',
          head: null,
          orphanedUnder: null,
          delegates: [],
          asks: [askRow],
          children: [],
        },
        {
          sessionKey: 'herdr:local:quiet',
          sessionName: 'Quiet session',
          shownAgent: null,
          host: 'local',
          project: null,
          depth: 0,
          isUnread: false,
          role: 'standalone',
          state: 'idle',
          goal: null,
          head: null,
          orphanedUnder: null,
          delegates: [],
          asks: [],
          children: [],
        },
      ],
    },
    asks: [askRow],
    findings: [
      {
        key: 'herdr:local:active/f1',
        sessionKey: 'herdr:local:active',
        sessionName: 'Active',
        lineage: [],
        host: 'local',
        shownAgent: null,
        finding: {
          id: 'f1',
          kind: 'issue',
          title: 'Nested scroll bled into outer pane',
          detail: null,
          path: null,
          at: now - 2_000,
          rowVersion: '1',
        },
      },
    ],
    prs: [
      {
        key: 'herdr:local:active/pr:owner/repo#42',
        owningSessionKey: 'herdr:local:active',
        owningSessionName: 'Active',
        owningHost: 'local',
        alsoMentionedIn: [],
        alsoMentionedNames: [],
        pr: {
          ref: 'owner/repo#42',
          number: 42,
          title: 'Replace scope popover with All tab',
          status: 'Ready',
          tone: 'notice',
          isBranchOwner: true,
          actions: ['Open PR'],
          headSha: null,
          updatedAt: now - 500,
        },
      },
    ],
    chips: [],
  }

  const collapsed = drawAllScreen({
    view,
    pageTitle: 'All sessions',
    selectedKey: null,
    expandedFolds: new Set(),
    now,
    lookup: () => undefined,
  })

  expect(collapsed.blocks.some(b => b.id === 'scoped:herdr:local:active/a1')).toBe(true)
  expect(collapsed.blocks.some(b => b.id === 'scoped-status-ask herdr:local:active/a1')).toBe(false)
  expect(collapsed.blocks.find(b => b.id === 'all-active')).toMatchObject({ kind: 'heading', text: 'Active', count: 1 })
  expect(collapsed.blocks.some(b => b.id === 'scoped-node herdr:local:active')).toBe(true)
  expect(collapsed.blocks.find(b => b.id === 'all-prs')).toMatchObject({ kind: 'heading', text: 'PRs', count: 1 })
  expect(collapsed.blocks.find(b => b.id === 'all-finds')).toMatchObject({ kind: 'heading', text: 'Finds', count: 1 })
  expect(collapsed.blocks.find(b => b.id === 'scoped-quiet')).toMatchObject({
    kind: 'heading',
    text: 'Quiet',
    count: 1,
  })
  expect(collapsed.blocks.some(b => b.id === 'scoped:herdr:local:active/pr:owner/repo#42')).toBe(false)
  expect(collapsed.blocks.some(b => b.id === 'scoped:herdr:local:active/f1')).toBe(false)
  expect(collapsed.blocks.some(b => b.id === 'scoped-node herdr:local:quiet')).toBe(false)

  const expanded = drawAllScreen({
    view,
    selectedKey: null,
    expandedFolds: new Set(['all-prs', 'all-finds', 'scoped-quiet']),
    now,
    lookup: () => undefined,
  })
  expect(expanded.blocks.some(b => b.id === 'scoped:herdr:local:active/pr:owner/repo#42')).toBe(true)
  expect(expanded.blocks.some(b => b.id === 'scoped:herdr:local:active/f1')).toBe(true)
  expect(expanded.blocks.some(b => b.id === 'scoped-node herdr:local:quiet')).toBe(true)

  const panel = await openPanel()
  const prsHeading = collapsed.blocks.find(b => b.id === 'all-prs')
  const findsHeading = collapsed.blocks.find(b => b.id === 'all-finds')
  expect(prsHeading?.kind === 'heading').toBe(true)
  expect(findsHeading?.kind === 'heading').toBe(true)
  if (prsHeading?.kind !== 'heading' || !prsHeading.buttons[0]) throw new Error('Missing prsHeading button')
  panel.panel.scopes.handleButton(prsHeading.buttons[0], panel.cx as never)
  if (findsHeading?.kind !== 'heading' || !findsHeading.buttons[0]) throw new Error('Missing findsHeading button')
  panel.panel.scopes.handleButton(findsHeading.buttons[0], panel.cx as never)
  expect(panel.panel.scopes.expandedFolds.has('all-prs')).toBe(true)
  expect(panel.panel.scopes.expandedFolds.has('all-finds')).toBe(true)
  const finds = collapsed.header?.jumps.find(j => j.id === 'jump-finds')
  if (!finds) throw new Error('Missing Finds link')
  panel.panel.scopes.jumpTo(finds, panel.cx as never)
  const selected = drawAllScreen({
    view,
    selectedKey: panel.panel.scopes.selectedKey,
    expandedFolds: panel.panel.scopes.expandedFolds,
    now,
    lookup: () => undefined,
  })
  expect(selected.blocks.filter(b => b.kind === 'row' && b.isSelected).map(b => b.id)).toEqual([
    'scoped:herdr:local:active/f1',
  ])
})

test('the current-session look reads its session again when the pane comes back from All', async () => {
  const panel = await openPanel()
  const before = panel.panel.page.read
  if (before?.is !== 'read') throw new Error('the panel read no session')
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.paint()
  await panel.settle()
  expect(panel.panel.page.read).toBe(before)
  const writtenAt = NOW + 5_000
  sessionFiles.set('here /app/inbox/sessions/s1.json', demoEnvelopeText({ writtenAt }))
  panel.panel.scopes.setScope({ kind: 'follow' }, panel.cx as never)
  panel.paint()
  await panel.settle()
  expect(panel.panel.page.readSession?.envelope.writtenAt).toBe(writtenAt)
})

test('HerdrProvider resolves named single-session tab ahead of stale OSC title, keeps it beside a shell split, and falls back on tabs shared with a session or another agent', () => {
  const provider = new HerdrProvider((machine, labelledHome) => ({
    machine,
    appHome: () => labelledHome ?? '/app',
    read: async () => ({ is: 'missing' as const }),
    write: async () => null,
    io: {
      now: () => 1_000,
      random: () => 0.5,
      write: async () => null,
      isGone: async () => false,
      claim: async () => true,
      wake: async () => undefined,
    },
  }))
  provider.syncTerminals(
    [
      {
        address: 't1',
        tabName: 'Web App',
        title: 'Generic coordinator session',
        ...CLAUDE_CODE,
        labels: { [SESSION_LABEL]: 's-named', [HOME_LABEL]: '/app', 'herdr.tab': 'tb1' },
      },
      {
        address: 't4',
        tabName: 'Web App',
        title: 'zsh',
        program: { name: 'zsh', shell: true },
        labels: { 'herdr.tab': 'tb1' },
      },
      {
        address: 't5',
        tabName: 'Docs',
        title: 'Write the guide',
        program: { name: 'Claude Code', shell: false, agent: true },
        state: 'live',
        report: { app: 'claude-code' },
        labels: { [SESSION_LABEL]: 's-beside-codex', [HOME_LABEL]: '/app', 'herdr.tab': 'tb3' },
      },
      {
        address: 't6',
        tabName: 'Docs',
        title: 'Codex',
        program: { key: 'codex', name: 'Codex', shell: false, agent: true },
        state: 'live',
        report: { app: 'codex' },
        labels: { 'herdr.tab': 'tb3' },
      },
      {
        address: 't2',
        tabName: 'Shared Tab',
        title: 'Task One',
        ...CLAUDE_CODE,
        labels: { [SESSION_LABEL]: 's-shared-1', [HOME_LABEL]: '/app', 'herdr.tab': 'tb2' },
      },
      {
        address: 't3',
        tabName: 'Shared Tab',
        title: 'Task Two',
        ...CLAUDE_CODE,
        labels: { [SESSION_LABEL]: 's-shared-2', [HOME_LABEL]: '/app', 'herdr.tab': 'tb2' },
      },
    ],
    1_000,
  )
  expect(provider.entryOf('herdr:local:s-named')?.name).toBe('Web App')
  expect(provider.entryOf('herdr:local:s-beside-codex')?.name).toBe('Write the guide')
  expect(provider.entryOf('herdr:local:s-shared-1')?.name).toBe('Task One')
  expect(provider.entryOf('herdr:local:s-shared-2')?.name).toBe('Task Two')
})

test('Quiet status fold collapses idle sessions behind Quiet · N and toggles via scoped-quiet-toggle', async () => {
  const now = 1_700_000_000_000
  const quietView: ScopedView = {
    scope: { kind: 'all' },
    isMultiSession: true,
    marksChildStatusSeen: false,
    canSayNothingNeeded: true,
    degradedSources: [],
    unreadSessions: 0,
    counts: { asks: 0, findings: 0, prs: 0, sessions: 2, running: 1, waiting: 0 },
    elsewhereAsks: 0,
    status: {
      nodes: [
        {
          sessionKey: 'herdr:local:active',
          sessionName: '✳ Active coordinator session',
          shownAgent: null,
          host: 'local',
          project: null,
          depth: 0,
          role: 'coordinator',
          state: 'running',
          goal: 'Ship UI polish',
          head: null,
          orphanedUnder: null,
          isUnread: false,
          delegates: [],
          asks: [],
          children: [],
        },
        {
          sessionKey: 'herdr:local:quiet',
          sessionName: 'Quiet session',
          shownAgent: null,
          host: 'local',
          project: null,
          depth: 0,
          role: 'standalone',
          state: 'idle',
          goal: null,
          head: null,
          orphanedUnder: null,
          isUnread: false,
          delegates: [],
          asks: [],
          children: [],
        },
      ],
    },
    asks: [],
    findings: [],
    prs: [],
    chips: [],
  }

  const collapsedStatus = drawScopedScreen({
    view: quietView,
    tab: 'overview',
    selectedKey: null,
    showQuietStatus: false,
    now,
    lookup: () => undefined,
  })
  const activeNodeBlock = collapsedStatus.blocks.find(b => b.id === 'scoped-node herdr:local:active')
  expect(activeNodeBlock?.kind === 'status' ? activeNodeBlock.name : '').toBe('Active')
  expect(activeNodeBlock?.kind === 'status' ? activeNodeBlock.under.map(u => u.text) : []).toEqual(['Ship UI polish'])
  const quietHeading = collapsedStatus.blocks.find(b => b.id === 'scoped-quiet')
  expect(quietHeading?.kind === 'heading' ? [quietHeading.text, quietHeading.count] : []).toEqual(['Quiet', 1])
  expect(collapsedStatus.blocks.some(b => b.id === 'scoped-node herdr:local:quiet')).toBe(false)

  const expandedStatus = drawScopedScreen({
    view: quietView,
    tab: 'overview',
    selectedKey: null,
    showQuietStatus: true,
    now,
    lookup: () => undefined,
  })
  expect(expandedStatus.blocks.some(b => b.id === 'scoped-node herdr:local:quiet')).toBe(true)

  const quietBtn = quietHeading?.kind === 'heading' ? quietHeading.buttons[0] : undefined
  expect(quietBtn?.id).toBe('scoped-quiet-toggle')
  const panel = await openPanel()
  expect(panel.panel.scopes.showQuietStatus).toBe(false)
  panel.panel.scopes.handleButton(quietBtn!, panel.cx as never)
  expect(panel.panel.scopes.showQuietStatus).toBe(true)
})
