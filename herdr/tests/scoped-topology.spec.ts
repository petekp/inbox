import { expect, test } from 'bun:test'

import { buildScopedView } from '../../core/view/scoped-view'
import { HOME_LABEL, SESSION_LABEL } from '../../core/remote/herdr-labels'
import { drawScopedScreen } from '../src/draw-scoped'
import { HerdrProvider } from '../src/herdr-provider'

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

test('HerdrProvider handles meta-coordinator roles, unique cross-machine fleet.domain fallback, and Asks lineage', async () => {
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
  // Cross-machine worker falls back to the unique live coordinator for fleet.domain=inbox
  expect(provider.entryOf('herdr:m2:s-worker')?.explicitParentKey).toBe('herdr:local:s-dom')
  // Ambiguous cross-machine fleet.domain=dup does NOT guess a parent
  expect(provider.entryOf('herdr:m3:s-dup-w')?.explicitParentKey).toBeNull()

  const meta = { ...provider.entryOf('herdr:local:s-meta')!.summary, state: 'idle' as const }
  const dom = { ...provider.entryOf('herdr:local:s-dom')!.summary, state: 'idle' as const }
  const workerSummary = {
    ...provider.entryOf('herdr:m2:s-worker')!.summary,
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
    expandedStatusAsks: new Set(),
    now,
    lookup: k => provider.entryOf(k),
  })
  const row = drawn.blocks.find(b => b.kind === 'row')
  expect(row?.kind === 'row' ? row.body.map(l => l.text) : []).toContain('Meta › Inbox › Worker · m2')
})
