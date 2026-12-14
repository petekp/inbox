import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import type { SessionSummary } from '../../core/domain/session-tree'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { pressFile } from '../../core/remote/herdr-press-file'
import { isRemoteRowDigest } from '../../core/remote/remote-commands'
import { writeLocalSummary } from '../../core/remote/local-provider'
import {
  applyLocalScopedPress,
  createBridgeLocalProvider,
  localCatalogId,
  reconcileLocalPressReceipt,
} from '../bridge/local-sessions'
import { clientSnapshot } from '../bridge/client-schema'
import { findCoordinatorRoots } from '../bridge/coordinator-roots'
import { prepareLocal } from '../bridge/local-actions'
import {
  buildScopeEntries,
  projectScopedSnapshot,
  registerScopedActions,
  resolveScopedAction,
} from '../bridge/scoped-view'
import { viewRequest } from '../bridge/view-request'
import { heartbeat } from '../bridge/viewers'
import { loadCachedInbox } from '../client-cache'
import { loadSavedDrafts } from '../client-recovery'
import { isSnapshot } from '../client-view'
import { fleetScopeId, isExactSessionOrScopeId, SCOPE_ALL_ID } from '../view-limits'

function sampleSummary(overrides: Partial<SessionSummary> & { sessionId: string; host?: string }): SessionSummary {
  const host = overrides.host ?? 'local'
  const provider = overrides.provider ?? 'herdr'
  const sessionKey = overrides.sessionKey ?? sessionKeyOf(provider, host, overrides.sessionId)
  return {
    format: 1,
    sessionKey,
    sessionId: overrides.sessionId,
    provider,
    client: overrides.client ?? 'claude-code',
    host,
    name: overrides.name ?? overrides.sessionId,
    project: overrides.project ?? '/repo/inbox',
    agent: overrides.agent ?? 'Claude',
    role: overrides.role ?? 'standalone',
    explicitParentKey: overrides.explicitParentKey ?? null,
    nativeParentKey: overrides.nativeParentKey ?? null,
    state: overrides.state ?? 'waiting',
    writtenAt: overrides.writtenAt ?? 1_700_000_000_000,
    pid: overrides.pid ?? null,
    goal: overrides.goal ?? 'Ship scoped inbox',
    head: overrides.head ?? null,
    isTurnRunning: overrides.isTurnRunning ?? false,
    isStopped: overrides.isStopped ?? false,
    stopReason: overrides.stopReason ?? null,
    counts: overrides.counts ?? { needsYou: 1, findings: 0, prs: 0 },
    asks: overrides.asks ?? [],
    findings: overrides.findings ?? [],
    prs: overrides.prs ?? [],
    delegates: overrides.delegates ?? [],
    unreachableSince: overrides.unreachableSince ?? null,
    unreachableWhy: overrides.unreachableWhy ?? null,
    capabilities: overrides.capabilities ?? {
      canFocus: false,
      remoteActions: ['answer', 'done', 'dismiss', 'type', 'resume'],
    },
  }
}

test('viewRequest and view-limits validate scope:all, fleet:<64-hex>, and mobile/desktop mode', () => {
  const fleetId = fleetScopeId('a'.repeat(64))
  expect(isExactSessionOrScopeId(SCOPE_ALL_ID)).toBe(true)
  expect(isExactSessionOrScopeId(fleetId)).toBe(true)
  expect(isExactSessionOrScopeId('b'.repeat(64))).toBe(true)
  expect(isExactSessionOrScopeId('scope:unknown')).toBe(false)

  expect(viewRequest({ session: SCOPE_ALL_ID, mode: 'mobile', schema: '2' })).toMatchObject({
    session: SCOPE_ALL_ID,
    mode: 'mobile',
    schema: '2',
  })
  expect(viewRequest({ session: fleetId })).toMatchObject({
    session: fleetId,
    mode: 'desktop',
  })
  expect(() => viewRequest({ session: 'scope:fleet:short' })).toThrow()
  expect(() => viewRequest({ session: SCOPE_ALL_ID, mode: 'tablet' })).toThrow()
})

test('createBridgeLocalProvider reads live summaries, prunes dead PIDs, and writes presses with remote expiry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'exact-local-'))
  try {
    const bridge = createBridgeLocalProvider({ stateFolder: dir })
    const fsOps = {
      async read(path: string) {
        return await Bun.file(path)
          .text()
          .catch(() => null)
      },
      async write(path: string, text: string) {
        await Bun.write(path, text)
      },
      async move(from: string, to: string) {
        const { rename } = await import('node:fs/promises')
        await rename(from, to)
      },
    }
    const now = 1_700_000_000_000
    const live = sampleSummary({
      sessionId: 'local-live',
      provider: 'local',
      client: 'omp',
      host: 'host-a',
      name: 'Live omp',
      pid: process.pid,
      writtenAt: now,
    })
    const dead = sampleSummary({
      sessionId: 'local-dead',
      provider: 'local',
      client: 'omp',
      host: 'host-a',
      name: 'Dead omp',
      pid: 999_999_999,
      writtenAt: now,
    })
    await writeLocalSummary(fsOps, dir, live)
    await writeLocalSummary(fsOps, dir, dead)

    const entries = await bridge.directory()
    expect(entries.map(e => e.session)).toEqual(['local-live'])
    expect(entries[0]?.id).toBe(localCatalogId(live.sessionKey))
    expect(entries[0]?.duplicate).toBe(false)
    expect(await bridge.isPressGone(live.sessionId, 'missing-press')).toBe(true)

    const cold = createBridgeLocalProvider({ stateFolder: dir })
    expect((await cold.findByCatalogId(entries[0]!.id))?.sessionId).toBe('local-live')

    const submitted = await applyLocalScopedPress({
      id: 'b'.repeat(64),
      requestKey: 'k'.repeat(64),
      requestText: '',
      sessionKey: live.sessionKey,
      rowId: 'q1',
      rowVersion: 'row-ver-1',
      press: { action: 'done', id: 'q1' },
      now,
      provider: cold,
    })
    expect('saved' in submitted).toBe(true)
    if ('saved' in submitted) {
      const pressId = submitted.saved.sent!.pressId
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 1000, cold)).toEqual({ done: false })
      expect(await reconcileLocalPressReceipt(submitted.saved, now + REMOTE_PRESS_EXPIRY_MS + 1, cold)).toMatchObject({
        done: true,
        updated: { state: 'expired', ok: false },
      })
      rmSync(join(dir, 'presses', live.sessionId, `${pressId}.json`))
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 16_000, cold)).toMatchObject({
        done: true,
        updated: { state: 'unconfirmed', ok: false },
      })
      await writeLocalSummary(fsOps, dir, { ...live, goal: 'Moved on without outcome', writtenAt: now + 1000 })
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 2000, cold)).toMatchObject({
        done: true,
        updated: { state: 'unconfirmed', ok: false },
      })

      await writeLocalSummary(fsOps, dir, {
        ...live,
        writtenAt: now + 2000,
        pressOutcomes: { [pressId]: { outcome: 'refused', at: now + 2000, reason: 'No matching row.' } },
      })
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 2100, cold)).toMatchObject({
        done: true,
        updated: { state: 'refused', ok: false, error: 'No matching row.' },
      })

      await writeLocalSummary(fsOps, dir, {
        ...live,
        writtenAt: now + 2200,
        pressOutcomes: { [pressId]: { outcome: 'stale', at: now + 2200 } },
      })
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 2300, cold)).toMatchObject({
        done: true,
        updated: { state: 'stale', ok: false },
      })

      await writeLocalSummary(fsOps, dir, {
        ...live,
        writtenAt: now + 2400,
        pressOutcomes: { [pressId]: { outcome: 'applied', at: now + 2400 } },
      })
      expect(await reconcileLocalPressReceipt(submitted.saved, now + 2500, cold)).toMatchObject({
        done: true,
        updated: { state: 'confirmed', ok: true },
      })
    }

    const outcome = await bridge.apply(live.sessionKey, { action: 'done', id: 'q1' }, [], now)
    expect(outcome.is).toBe('taken')
    if (outcome.is === 'taken') {
      const text = await Bun.file(join(dir, 'presses', 'local-live', `${outcome.pressId}.json`)).text()
      const parsed = pressFile(text)
      expect(parsed.ok).toBe(true)
      if (parsed.ok && 'when' in parsed.file) {
        expect(parsed.file.when).toEqual([{ kind: 'expires-at', at: now + REMOTE_PRESS_EXPIRY_MS }])
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('projectScopedSnapshot passes isSnapshot, orders mobile Tier 1->2->3, deduplicates PRs, and flags degraded sources', () => {
  const now = 1_700_000_000_000
  const coordKey = sessionKeyOf('herdr', 'host-a', 's-coord')
  const childKey = sessionKeyOf('herdr', 'host-b', 's-child')
  const downKey = sessionKeyOf('herdr', 'host-b', 's-down')

  const coord = sampleSummary({
    sessionId: 's-coord',
    host: 'host-a',
    role: 'coordinator',
    name: 'Coordinator',
    sessionKey: coordKey,
    writtenAt: now,
    asks: [
      {
        id: 'q-design',
        kind: 'question',
        title: 'Pick color palette',
        context: null,
        options: ['Warm', 'Cool'],
        rec: 'Warm',
        recReason: null,
        isDesignChoice: true,
        desktopOnly: false,
        at: now - 10,
        holdsUp: [],
        actions: ['Warm', 'Cool'],
      },
      {
        id: 'q-std',
        kind: 'question',
        title: 'Ship API migration?',
        context: 'Blocks staging',
        options: ['Ship', 'Hold'],
        rec: 'Ship',
        recReason: 'Tests green',
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 100,
        holdsUp: ['Billing'],
        actions: ['Ship', 'Hold'],
      },
    ],
    prs: [
      {
        ref: 'org/repo#42',
        number: 42,
        title: 'Fix sync overlay',
        status: '2 checks failing',
        tone: 'error',
        isBranchOwner: true,
        updatedAt: now,
        actions: [],
        headSha: 'abc123',
      },
    ],
  })

  const child = sampleSummary({
    sessionId: 's-child',
    host: 'host-b',
    explicitParentKey: coordKey,
    name: 'Worker',
    sessionKey: childKey,
    isStopped: true,
    writtenAt: now,
    asks: [
      {
        id: 'session',
        kind: 'stop',
        title: 'Stopped: Rate limit',
        context: null,
        options: [],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 200,
        holdsUp: [],
        actions: ['Resume'],
      },
    ],
    prs: [
      {
        ref: 'org/repo#42',
        number: 42,
        title: 'Fix sync overlay',
        status: '2 checks failing',
        tone: 'error',
        isBranchOwner: false,
        updatedAt: now - 50,
        actions: [],
        headSha: 'abc123',
      },
    ],
  })

  const unreachable = sampleSummary({
    sessionId: 's-down',
    host: 'host-b',
    state: 'unreachable',
    name: 'Offline worker',
    sessionKey: downKey,
    counts: { needsYou: 0, findings: 0, prs: 0 },
  })

  const down = { provider: 'herdr', host: 'host-b', cause: 'unreachable' as const, why: 'timeout', since: 0 }
  const { view, actions } = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [coord, child, unreachable],
    degraded: [{ ...down, affectedSessionKeys: [downKey] }],
    mode: 'mobile',
    now,
  })
  registerScopedActions(actions)

  expect(isSnapshot(view)).toBe(true)
  expect(clientSnapshot(view, '1').session).toBe(SCOPE_ALL_ID)
  expect(clientSnapshot(view, '2').session).toBe(SCOPE_ALL_ID)

  // Tier 1 (stop) -> Tier 2 (standard question) -> Tier 3 (design choice); zero "For desk" labels.
  expect(view.asks.map(a => a.title)).toEqual(['Stopped: Rate limit', 'Ship API migration?', 'Pick color palette'])
  expect(JSON.stringify(view.asks).toLowerCase()).not.toContain('for desk')

  expect(view.statusRows.every(r => r.seen.length === 0)).toBe(true)
  const inlineAsk = view.statusRows.find(r => r.kind === 'ask' && r.title === 'Ship API migration?')
  const inlineAskRow = view.asks.find(a => a.id === inlineAsk?.ask)
  if (!inlineAskRow) throw new Error('The Status ask names no Asks row')
  const target = resolveScopedAction(inlineAskRow.actions[0]?.key ?? '')
  expect(target?.sessionKey).toBe(coordKey)
  expect(target?.isRemote).toBe(true)

  // PR branch-owner deduplication keeps #42 once and names secondary session.
  expect(view.prLines).toHaveLength(1)
  expect(view.prLines[0]?.href).toBe('https://github.com/org/repo/pull/42')
  expect(view.prLines[0]?.detail).toContain('Also mentioned in Worker')

  // Degraded host consolidated banner + suppressed "Nothing needed".
  expect(view.banners).toHaveLength(1)
  expect(view.banners[0]?.title).toContain('host-b')
  expect(view.asksEmptyTitle.toLowerCase()).not.toContain('nothing needed')
})

test('viewer heartbeat on scope:all returns disabled no-op and drafts preserve scope:all', async () => {
  expect(await heartbeat({ session: SCOPE_ALL_ID })).toEqual({
    enabled: false,
    generation: -1,
    sequence: -1,
    expiresAt: 0,
    hostNow: 0,
    released: true,
  })

  const saved = [
    {
      id: `${SCOPE_ALL_ID}:row1`,
      row: 'row1',
      session: SCOPE_ALL_ID,
      title: 'Scoped draft',
      key: 'k'.repeat(64),
      text: 'Hold on',
    },
  ]
  const storage = {
    fs: {
      readFile: async (path: string) =>
        new TextEncoder().encode(path.endsWith('drafts.json') ? JSON.stringify(saved) : '[]'),
      atomicWriteFile: async () => undefined,
      readdir: async () => [],
      unlink: async () => undefined,
    },
  }
  const drafts = await loadSavedDrafts(storage as never, async () => {
    throw new Error('directory should not be fetched for scope drafts')
  })
  expect(drafts).toEqual(saved)
})

test('scoped snapshots set key=scopeId, format Fleet names, isolate scope keys, support Open PR, and guard dialog/options/status', async () => {
  const now = 1_700_000_000_000
  const coordKey = sessionKeyOf('herdr', 'host-a', 's-coord')
  const childKey = sessionKeyOf('herdr', 'host-b', 's-child')
  const coordId = localCatalogId(coordKey)
  const fleetId = fleetScopeId(coordId)

  const coord = sampleSummary({
    sessionId: 's-coord',
    host: 'host-a',
    role: 'coordinator',
    name: 'Coordinator',
    sessionKey: coordKey,
    writtenAt: now,
    asks: [
      {
        id: 'q-prefix',
        kind: 'question',
        title: 'Proceed?',
        context: null,
        options: ['Yes, always', 'Yes'],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 10,
        holdsUp: [],
        actions: ['Yes, always', 'Yes'],
        rowVersion: '1111111111111',
      },
      {
        id: 'q-perm',
        kind: 'permission',
        title: 'Allow shell command?',
        context: null,
        options: ['Allow'],
        rec: 'Allow',
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now - 5,
        holdsUp: [],
        actions: ['Allow'],
      },
    ],
    prs: [
      {
        ref: 'org/repo#99',
        number: 99,
        title: 'Scoped open PR test',
        status: 'ready',
        tone: 'notice',
        headSha: null,
        isBranchOwner: true,
        updatedAt: now,
        actions: [],
      },
    ],
  })
  const child = sampleSummary({
    sessionId: 's-child',
    host: 'host-b',
    explicitParentKey: coordKey,
    name: 'ReadOnly Child',
    sessionKey: childKey,
    writtenAt: now,
    asks: [
      {
        id: 'q-ro',
        kind: 'question',
        title: 'Read only ask?',
        context: null,
        options: ['Approve'],
        rec: null,
        recReason: null,
        isDesignChoice: false,
        desktopOnly: false,
        at: now,
        holdsUp: [],
        actions: ['Approve'],
      },
    ],
  })

  const { view, actions } = projectScopedSnapshot({
    scopeId: fleetId,
    summaries: [coord, child],
    mode: 'desktop',
    now,
    idOfSessionKey: k => (k === coordKey ? coordId : localCatalogId(k)),
    isReadOnlySession: s => s.sessionKey === childKey,
  })
  registerScopedActions(actions)

  // Key matches scopeId so client cache accepts it, and name unwraps Summary.name.
  expect(view.key).toBe(fleetId)
  expect(view.name).toBe('Coordinator')
  const cachedStorage = {
    fs: {
      readFile: async () => new TextEncoder().encode(JSON.stringify({ origin: 'http://127.0.0.1:8877', views: [] })),
      atomicWriteFile: async () => undefined,
      readdir: async () => [],
      unlink: async () => undefined,
    },
  }
  const cached = await loadCachedInbox(cachedStorage as never, 'http://127.0.0.1:8877', fleetId, async () => view)
  expect(cached.key).toBe(fleetId)

  // Prefix options preserve distinct buttons and digests use row-sha256-v2:.
  const prefixAsk = view.asks.find(a => a.title === 'Proceed?')!
  expect(isRemoteRowDigest(prefixAsk.version)).toBe(true)
  expect(prefixAsk.options.map(o => [o.label, o.button.key])).toEqual([
    ['Yes, always', prefixAsk.actions[0]!.key],
    ['Yes', prefixAsk.actions[1]!.key],
  ])
  expect(prefixAsk.options[0]!.button.key).not.toBe(prefixAsk.options[1]!.button.key)

  // Permission ask excludes Reply & Dismiss.
  const permAsk = view.asks.find(a => a.title === 'Allow shell command?')!
  expect(permAsk.actions.some(a => a.command === 'reply' || a.label === 'Dismiss')).toBe(false)

  // Read-only session disables non-local press actions.
  const roAsk = view.asks.find(a => a.title === 'Read only ask?')!
  expect(roAsk.actions.every(a => a.disabled)).toBe(true)

  // Inline Status rows emit branch + empty jointArm + distinct press action keys.
  const inlineStatuses = view.statusRows.filter(r => r.kind === 'ask')
  expect(inlineStatuses.length).toBeGreaterThan(0)
  expect(inlineStatuses.every(r => r.jointArm === '' && (r.branch === 'mid' || r.branch === 'last'))).toBe(true)

  // Open PR passes row-sha256-v2 version, PrLine.id === control.row, and rejects cross-scope keys.
  const prLine = view.prLines[0]!
  const openControl = prLine.controls.find(c => c.command === 'local')!
  expect(prLine.id).toBe(openControl.row)
  expect(isRemoteRowDigest(openControl.version)).toBe(true)
  expect(resolveScopedAction(openControl.key, SCOPE_ALL_ID)).toBeUndefined()
  expect(resolveScopedAction(openControl.key, fleetId)?.rowId).toBe(openControl.row)
  const localPrepared = await prepareLocal({
    session: fleetId,
    key: openControl.key,
    operation: 'a'.repeat(32),
    row: openControl.row,
    version: openControl.version,
  })
  expect(localPrepared.ok).toBe(true)
  expect(localPrepared.effects[0]?.kind).toBe('open')

  // Coordinator subtree ask aggregation for scope directory entries.
  const entryList = [
    {
      id: coordId,
      session: 's-coord',
      name: 'Coordinator',
      project: 'inbox',
      location: 'host-a',
      host: 'host-a',
      agent: 'Claude',
      state: 'active' as const,
      reason: '',
      asks: 0,
      attention: '',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
    {
      id: localCatalogId(childKey),
      session: 's-child',
      name: 'Child',
      project: 'inbox',
      location: 'host-b',
      host: 'host-b',
      agent: 'Claude',
      state: 'waiting' as const,
      reason: '',
      asks: 2,
      attention: 'Asks 2',
      fresh: true,
      readOnly: false,
      duplicate: false,
    },
  ]
  const meta = new Map([
    [coordId, { role: 'coordinator' as const, labels: [], herdr: null, domain: null }],
    [localCatalogId(childKey), { role: 'coordinator' as const, labels: ['s-coord'], herdr: null, domain: null }],
  ])
  const roots = findCoordinatorRoots(entryList, meta, new Map())
  expect(roots).toEqual([{ catalogId: coordId, name: 'Coordinator', asks: 2, state: 'waiting', attention: 'Asks 2' }])
  const scopeEntries = buildScopeEntries(entryList, roots)
  expect(scopeEntries[1]?.name).toBe('Coordinator')
  expect(scopeEntries[1]?.asks).toBe(2)
})
