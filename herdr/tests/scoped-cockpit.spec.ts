import { expect, test } from 'bun:test'

import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import type { ScopedView } from '../../core/view/scoped-view'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider } from '../src/herdr-provider'
import { allOf, appModules, focusTerminal, openPanel } from './gpui-stand-in'

test('Scope bar renders a single-line trigger without Follow shortcut, opens Current session in menu, and preserves pinning across focus changes', async () => {
  const panel = await openPanel()
  const multiTerminals = [
    ...appModules.herdr.terminals(),
    { address: 't3', labels: { [SESSION_LABEL]: 's2' }, program: { name: 'Claude Code', shell: false } },
  ]
  panel.panel.scopes.syncTerminals(multiTerminals, false, panel.cx as never)
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)

  const root = panel.paint()
  const trigger = allOf(root).find(n => n.id === 'scope-trigger')
  expect(trigger).toBeDefined()
  expect(allOf(root).find(n => n.id === 'scope-follow')).toBeUndefined()
  expect(allOf(root).find(n => n.id === 'scope-menu')).toBeUndefined()

  panel.click(trigger!)
  const openRoot = panel.paint()
  expect(allOf(openRoot).find(n => n.id === 'scope-menu')).toBeDefined()
  expect(allOf(openRoot).find(n => n.id === 'scope-option-all')).toBeDefined()
  const currentOpt = allOf(openRoot).find(n => n.id === 'scope-option-follow')
  expect(currentOpt).toBeDefined()
  const viewModel = panel.panel.scopes.viewFor('t1', 0)
  expect(viewModel.bar.menuItems.find(m => m.id === 'follow')?.label).toBe('Current session')

  panel.panel.onKey('escape', [], [], panel.cx as never, viewModel.bar.menuItems)
  expect(panel.panel.scopes.scopeMenuOpen).toBe(false)

  panel.panel.onKey('s', [], [], panel.cx as never, viewModel.bar.menuItems)
  expect(panel.panel.scopes.scopeMenuOpen).toBe(true)
  panel.panel.onKey('down', [], [], panel.cx as never, viewModel.bar.menuItems)
  panel.panel.onKey('enter', [], [], panel.cx as never, viewModel.bar.menuItems)
  expect(panel.panel.scopes.scopeMenuOpen).toBe(false)

  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  focusTerminal('t2')
  panel.paint()
  expect(panel.panel.scopes.isPinned()).toBe(true)

  focusTerminal('t1')
  const withCurrentOpen = panel.paint()
  panel.click(allOf(withCurrentOpen).find(n => n.id === 'scope-trigger')!)
  const openedMenu = panel.paint()
  panel.click(allOf(openedMenu).find(n => n.id === 'scope-option-follow')!)
  expect(panel.panel.scopes.isPinned()).toBe(false)
})

test('the current-session look reads its session again when the pane comes back from All', async () => {
  const panel = await openPanel()
  const before = panel.panel.read
  if (before?.is !== 'read') throw new Error('the panel read no session')
  panel.panel.scopes.setScope({ kind: 'all' }, panel.cx as never)
  panel.paint()
  await panel.settle()
  expect(panel.panel.read).toBe(before)
  panel.panel.scopes.setScope({ kind: 'follow' }, panel.cx as never)
  panel.paint()
  await panel.settle()
  expect(panel.panel.read).not.toBe(before)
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
        program: { name: 'Claude Code', shell: false },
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
        labels: { [SESSION_LABEL]: 's-beside-codex', [HOME_LABEL]: '/app', 'herdr.tab': 'tb3' },
      },
      {
        address: 't6',
        tabName: 'Docs',
        title: 'Codex',
        program: { key: 'codex', name: 'Codex', shell: false, agent: true },
        labels: { 'herdr.tab': 'tb3' },
      },
      {
        address: 't2',
        tabName: 'Shared Tab',
        title: 'Task One',
        program: { name: 'Claude Code', shell: false },
        labels: { [SESSION_LABEL]: 's-shared-1', [HOME_LABEL]: '/app', 'herdr.tab': 'tb2' },
      },
      {
        address: 't3',
        tabName: 'Shared Tab',
        title: 'Task Two',
        program: { name: 'Claude Code', shell: false },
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
          agent: 'Claude',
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
          agent: 'Claude',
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
