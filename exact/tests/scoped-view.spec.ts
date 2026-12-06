import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { REMOTE_PRESS_EXPIRY_MS } from '../../core/domain/preconditions'
import type { SessionSummary } from '../../core/domain/session-tree'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { pressFile } from '../../core/remote/herdr-press-file'
import { writeLocalSummary } from '../../core/remote/local-provider'
import { createBridgeLocalProvider, localCatalogId } from '../bridge/local-sessions'
import { clientSnapshot } from '../bridge/client-schema'
import { projectScopedSnapshot, registerScopedActions, resolveScopedAction } from '../bridge/scoped-view'
import { viewRequest } from '../bridge/view-request'
import { heartbeat } from '../bridge/viewers'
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

  const { view, actions } = projectScopedSnapshot({
    scopeId: SCOPE_ALL_ID,
    summaries: [coord, child, unreachable],
    degraded: [
      { provider: 'herdr', host: 'host-b', why: 'ssh timeout', since: now - 500, affectedSessionKeys: [downKey] },
    ],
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

  // Inline Status rows preserve marksChildStatusSeen = false (seen: []) and carry inline actions.
  expect(view.statusRows.every(r => r.seen.length === 0)).toBe(true)
  const inlineAsk = view.statusRows.find(r => r.kind === 'ask' && r.title === 'Ship API migration?')
  expect(inlineAsk?.actions.length).toBeGreaterThan(0)
  const target = resolveScopedAction(inlineAsk!.actions[0]!.key)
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
