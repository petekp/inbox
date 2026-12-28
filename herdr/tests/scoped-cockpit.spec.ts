import { expect, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ScopedView } from '../../core/view/scoped-view'
import { drawAllScreen } from '../src/draw-all'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider } from '../src/herdr-provider'
import { RowClock } from '../src/row-clock'
import { openPanel } from './gpui-stand-in'

const CLAUDE_CODE = { program: { name: 'Claude Code', shell: false }, state: 'live', report: { app: 'claude-code' } }

test("drawAllScreen lists a coordinator's asks once, under its goal, with no Finds, and a quiet project on one line", () => {
  const now = 1_700_000_000_000
  const askRow = {
    key: 'herdr:local:active/a1',
    sessionKey: 'herdr:local:active',
    sessionName: 'Active',
    shortName: 'Active',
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
    terminals: [],
    degradedSources: [],
    counts: { asks: 1, findings: 1, prs: 1, sessions: 2, running: 1, waiting: 1 },
    elsewhereAsks: 0,
    settled: { asks: [], findings: [] },
    status: {
      nodes: [
        {
          sessionKey: 'herdr:local:active',
          sessionName: '✳ Active coordinator session',
          shownAgent: null,
          host: 'local',
          project: null,
          repo: null,
          steps: [],
          writtenAt: now,
          depth: 0,
          isUnread: false,
          role: 'coordinator',
          hasCoordinatorLabel: true,
          state: 'running',
          isWorking: true,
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
          repo: null,
          steps: [],
          writtenAt: now,
          depth: 0,
          isUnread: false,
          role: 'standalone',
          state: 'idle',
          isWorking: false,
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
        shortName: 'Active',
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

  const drawn = drawAllScreen({
    view,
    selectedKey: null,
    expandedFolds: new Set(),
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  const idsOf = (id: string) => drawn.blocks.filter(b => b.id === id)

  expect(idsOf('scoped:herdr:local:active/a1')).toHaveLength(1)
  expect(idsOf('scoped:herdr:local:active/f1')).toEqual([])
  expect(idsOf('goal herdr:local:active')).toMatchObject([{ kind: 'goal', text: 'Ship UI polish' }])
  expect(idsOf('project herdr:local:active')).toMatchObject([{ kind: 'project' }])
  expect(idsOf('project herdr:local:quiet')).toMatchObject([{ kind: 'work', name: 'Quiet session' }])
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

test('Quiet status fold collapses idle sessions behind Quiet N and toggles via scoped-quiet-toggle', async () => {
  const now = 1_700_000_000_000
  const quietView: ScopedView = {
    scope: { kind: 'all' },
    isMultiSession: true,
    marksChildStatusSeen: false,
    canSayNothingNeeded: true,
    degradedSources: [],
    unreadSessions: 0,
    terminals: [],
    counts: { asks: 0, findings: 0, prs: 0, sessions: 2, running: 1, waiting: 0 },
    elsewhereAsks: 0,
    settled: { asks: [], findings: [] },
    status: {
      nodes: [
        {
          sessionKey: 'herdr:local:active',
          sessionName: '✳ Active coordinator session',
          shownAgent: null,
          host: 'local',
          project: null,
          repo: null,
          steps: [],
          writtenAt: now,
          depth: 0,
          role: 'coordinator',
          hasCoordinatorLabel: true,
          state: 'running',
          isWorking: true,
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
          repo: null,
          steps: [],
          writtenAt: now,
          depth: 0,
          role: 'standalone',
          state: 'idle',
          isWorking: false,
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
    clock: new RowClock(now),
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
    clock: new RowClock(now),
    lookup: () => undefined,
  })
  expect(expandedStatus.blocks.some(b => b.id === 'scoped-node herdr:local:quiet')).toBe(true)

  const quietBtn = quietHeading?.kind === 'heading' ? quietHeading.buttons[0] : undefined
  expect(quietBtn?.id).toBe('scoped-quiet-toggle')
  const panel = await openPanel()
  expect(panel.panel.scopes.all.expandedFolds.has('scoped-quiet')).toBe(false)
  if (quietBtn === undefined) throw new Error('Missing the Quiet fold button')
  panel.panel.scopes.all.handleButton(quietBtn, panel.panel.scopes.all.drawn, panel.cx as never)
  expect(panel.panel.scopes.all.expandedFolds.has('scoped-quiet')).toBe(true)
})
