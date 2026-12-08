import { hostname } from 'node:os'
import type { SessionKey, SessionRole, SessionSummary } from '../../core/domain/session-tree'
import {
  herdrSessionTitle,
  normalizeSessionRole,
  sessionDisplayName,
  sessionKeyOf,
} from '../../core/domain/session-tree'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { DegradedSource } from '../../core/view/scoped-view'
import type { Result } from '../app.contract'
import type { HostBinding, SessionBinding } from './binding'
import type { Terminal } from './core'
import { desktopBinding, desktopDirectory } from './desktop'
import { bridgeLocalProvider, localCatalogId } from './local-sessions'
import { projectScopedSnapshot, registerScopedActions } from './scoped-view'
import { currentView } from './view'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]
type HerdrMeta = {
  role: SessionRole | null
  explicitParentRaw: string | null
  nativeParentRaw: string | null
  fleetDomain?: string | null
}

function entrySortRank(entry: Pick<DirectoryEntry, 'state' | 'asks'>): number {
  if (entry.state === 'ended') return 4
  if (entry.asks > 0) return 0
  if (entry.state === 'waiting') return 1
  if (entry.state === 'working') return 2
  return 3
}

/** Attention-first directory sort: open asks, waiting, working, idle/other, ended. */
export function compareDirectoryEntries(a: DirectoryEntry, b: DirectoryEntry): number {
  const rankDiff = entrySortRank(a) - entrySortRank(b)
  if (rankDiff !== 0) return rankDiff
  if (a.asks !== b.asks) return b.asks - a.asks
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

/** Resolves a Herdr terminal display name from explicit label, single-session tab, or title. */
export function herdrTerminalName(terminal: Terminal, sharedTab: boolean): string {
  return herdrSessionTitle({
    explicitTitle: terminal.labels?.['inbox.title'],
    where: terminal.labels?.['where'],
    title: terminal.title,
    name: terminal.name,
    programName: terminal.status?.app,
    sharedTab,
    fallback: 'Agent session',
  })
}

function emptyFederatedSummary(o: {
  sessionKey: SessionKey
  sessionId: string
  provider: SessionSummary['provider']
  client: string
  host: string
  name: string
  agent: string
  role: SessionRole | null
  explicitParentKey: SessionKey | null
  nativeParentKey: SessionKey | null
  state: 'ended' | 'unreachable'
  reason: string
  now: number
}): SessionSummary {
  return {
    format: 1,
    sessionKey: o.sessionKey,
    sessionId: o.sessionId,
    provider: o.provider,
    client: o.client,
    host: o.host,
    name: o.name,
    project: null,
    agent: o.agent,
    role: o.role ?? 'standalone',
    explicitParentKey: o.explicitParentKey,
    nativeParentKey: o.nativeParentKey,
    state: o.state,
    writtenAt: o.now,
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
    unreachableSince: o.state === 'unreachable' ? o.now : null,
    unreachableWhy: o.state === 'unreachable' ? o.reason || 'Host unreachable' : null,
    capabilities: { canFocus: false, remoteActions: [] },
  }
}

export function findCoordinatorRoots(
  combined: readonly DirectoryEntry[],
  metaById: ReadonlyMap<string, HerdrMeta>,
  terminalsByAddress: ReadonlyMap<string, Terminal>,
  localSummaryById?: (catalogId: string) => SessionSummary | undefined,
): { catalogId: string; name: string; asks: number; state: DirectoryEntry['state']; attention: string }[] {
  const byId = new Map(combined.map(e => [e.id, e]))
  const idByKey = new Map<SessionKey, string>()
  const idsBySession = new Map<string, string[]>()
  for (const entry of combined) {
    const list = idsBySession.get(entry.session)
    if (list) list.push(entry.id)
    else idsBySession.set(entry.session, [entry.id])
    const local = localSummaryById?.(entry.id)
    if (local) idByKey.set(local.sessionKey, entry.id)
  }
  const idByAddress = new Map<string, string>()
  for (const [address, t] of terminalsByAddress) {
    const sid = t.labels['inbox.session']
    const ids = sid ? idsBySession.get(sid) : undefined
    if (ids?.length === 1) idByAddress.set(address, ids[0]!)
  }
  const coordinatorByDomain = new Map<string, string>()
  const domainCoordinators = new Map<string, string[]>()
  for (const entry of combined) {
    if (entry.state === 'ended') continue
    const meta = metaById.get(entry.id)
    const effectiveRole = normalizeSessionRole(meta?.role ?? localSummaryById?.(entry.id)?.role)
    if (effectiveRole === 'coordinator' && meta?.fleetDomain) {
      coordinatorByDomain.set([entry.host, meta.fleetDomain].join('\u0000'), entry.id)
      const list = domainCoordinators.get(meta.fleetDomain)
      if (list) list.push(entry.id)
      else domainCoordinators.set(meta.fleetDomain, [entry.id])
    }
  }
  const resolveRef = (ref: string | null | undefined, selfId: string): string | undefined => {
    if (!ref) return undefined
    const direct = idByKey.get(ref) ?? idByAddress.get(ref)
    if (direct && direct !== selfId) return direct
    const parts = ref.split(':')
    const candidate = parts.length >= 3 ? parts.slice(2).join(':') : ref
    const matches = (idsBySession.get(candidate) ?? []).filter(id => id !== selfId)
    return matches.length === 1 ? matches[0] : undefined
  }
  const parentOf = new Map<string, string>()
  const hasChild = new Set<string>()
  for (const entry of combined) {
    const id = entry.id
    const meta = metaById.get(id)
    const local = localSummaryById?.(id)
    const effectiveRole = normalizeSessionRole(meta?.role ?? local?.role)
    const directTarget =
      resolveRef(meta?.explicitParentRaw ?? local?.explicitParentKey, id) ?? resolveRef(meta?.nativeParentRaw, id)
    const sameHostCoord = meta?.fleetDomain
      ? coordinatorByDomain.get([entry.host, meta.fleetDomain].join('\u0000'))
      : undefined
    const uniqueDomain = meta?.fleetDomain ? domainCoordinators.get(meta.fleetDomain) : undefined
    const crossHostCoord = uniqueDomain?.length === 1 ? uniqueDomain[0] : undefined
    const domainTarget =
      directTarget === undefined && effectiveRole !== 'coordinator' && meta?.fleetDomain
        ? (sameHostCoord ?? crossHostCoord)
        : undefined
    const target = directTarget ?? domainTarget
    if (target && target !== id) {
      hasChild.add(target)
      parentOf.set(id, target)
    }
  }
  const subtree = new Map<string, DirectoryEntry[]>()
  for (const entry of combined) {
    const ancestors = new Set<string>()
    let cur: string | undefined = entry.id
    while (cur && !ancestors.has(cur)) {
      ancestors.add(cur)
      const list = subtree.get(cur)
      if (list) list.push(entry)
      else subtree.set(cur, [entry])
      cur = parentOf.get(cur)
    }
  }
  const roots: { catalogId: string; name: string; asks: number; state: DirectoryEntry['state']; attention: string }[] =
    []
  for (const entry of combined) {
    if (parentOf.has(entry.id)) continue
    const meta = metaById.get(entry.id)
    const local = localSummaryById?.(entry.id)
    const effectiveRole = normalizeSessionRole(meta?.role ?? local?.role)
    if (effectiveRole === 'coordinator' || hasChild.has(entry.id)) {
      const e = byId.get(entry.id)!
      const members = subtree.get(e.id) ?? [e]
      if (members.every(m => m.state === 'ended')) continue
      const asks = members.reduce((sum, m) => sum + m.asks, 0)
      const state: DirectoryEntry['state'] =
        asks > 0 || members.some(m => m.state === 'waiting')
          ? 'waiting'
          : members.some(m => m.state === 'working')
            ? 'working'
            : e.state
      const attention = asks > 0 ? `Asks ${asks}` : e.attention
      roots.push({
        catalogId: e.id,
        name: sessionDisplayName(e.name),
        asks,
        state,
        attention,
      })
    }
  }
  return roots.sort((a, b) => {
    if (a.asks > 0 !== b.asks > 0) return a.asks > 0 ? -1 : 1
    if (a.asks !== b.asks) return b.asks - a.asks
    const aWork = a.state === 'working' ? 1 : 0
    const bWork = b.state === 'working' ? 1 : 0
    if (aWork !== bWork) return bWork - aWork
    return a.name.localeCompare(b.name)
  })
}

export async function federatedScopedView(opts: {
  scopeId: string
  mode: 'mobile' | 'desktop'
  herdrEntries: ReadonlyMap<string, { binding: SessionBinding; entry: Omit<DirectoryEntry, 'duplicate'> }>
  metaById: ReadonlyMap<string, HerdrMeta>
  terminals: readonly Terminal[]
  folds?: readonly string[]
  now?: number
}): Promise<Result<'loadInbox'>> {
  const now = opts.now ?? Date.now()
  const summaries: SessionSummary[] = []
  const idByKey = new Map<SessionKey, string>()
  const knownSessionIds = new Set<string>()
  const expectedDigests = new Map<SessionKey, Map<string, string>>()
  const readOnlyKeys = new Set<SessionKey>()
  const degradedBySource = new Map<
    string,
    { provider: SessionSummary['provider']; host: string; since: number; why: string; keys: SessionKey[] }
  >()

  const keyByAddress = new Map<string, SessionKey>()
  const keyBySessionId = new Map<string, SessionKey>()
  const coordinatorByDomain = new Map<string, SessionKey>()
  const domainCoordinators = new Map<string, SessionKey[]>()
  for (const [catalogId, { binding, entry }] of opts.herdrEntries) {
    void catalogId
    knownSessionIds.add(entry.session)
    const key = sessionKeyOf('herdr', binding.machine ?? 'local', entry.session)
    keyByAddress.set(binding.terminal, key)
    keyBySessionId.set(binding.session, key)
    const meta = opts.metaById.get(catalogId)
    if (entry.state !== 'ended' && meta?.role === 'coordinator' && meta.fleetDomain) {
      coordinatorByDomain.set([binding.machine ?? 'local', meta.fleetDomain].join('\u0000'), key)
      const byDomain = domainCoordinators.get(meta.fleetDomain)
      if (byDomain) byDomain.push(key)
      else domainCoordinators.set(meta.fleetDomain, [key])
    }
  }
  const resolveParent = (raw: string | null | undefined, machine: string | undefined): SessionKey | null => {
    if (!raw) return null
    if (raw.includes(':')) return raw
    const direct = keyByAddress.get(raw) ?? (machine ? keyByAddress.get(`${machine}/${raw}`) : undefined)
    return direct ?? keyBySessionId.get(raw) ?? null
  }

  const recordDegraded = (provider: SessionSummary['provider'], host: string, why: string, sessionKey: SessionKey) => {
    const key = `${provider}\0${host}`
    const prev = degradedBySource.get(key)
    if (!prev)
      degradedBySource.set(key, { provider, host, since: now, why: why || 'Host disconnected.', keys: [sessionKey] })
    else prev.keys.push(sessionKey)
  }

  const localSummaries: SessionSummary[] = []
  await Promise.all([
    ...[...opts.herdrEntries.entries()].map(async ([catalogId, { binding, entry }]) => {
      const sessionKey = sessionKeyOf('herdr', binding.machine ?? 'local', binding.session)
      const meta = opts.metaById.get(catalogId)
      const directParentKey = resolveParent(meta?.explicitParentRaw, binding.machine)
      const nativeParentKey = resolveParent(meta?.nativeParentRaw, binding.machine)
      const sameHostCoord = meta?.fleetDomain
        ? coordinatorByDomain.get([binding.machine ?? 'local', meta.fleetDomain].join('\u0000'))
        : undefined
      const uniqueDomain = meta?.fleetDomain ? domainCoordinators.get(meta.fleetDomain) : undefined
      const crossHostCoord = uniqueDomain?.length === 1 ? uniqueDomain[0] : undefined
      const domainParent =
        meta?.role !== 'coordinator' && directParentKey === null && nativeParentKey === null && meta?.fleetDomain
          ? (sameHostCoord ?? crossHostCoord ?? null)
          : null
      const explicitParentKey =
        directParentKey ?? (domainParent !== null && domainParent !== sessionKey ? domainParent : null)
      idByKey.set(sessionKey, catalogId)

      if (entry.state === 'ended') {
        summaries.push(
          emptyFederatedSummary({
            sessionKey,
            sessionId: entry.session,
            provider: 'herdr',
            client: entry.agent,
            host: entry.host,
            name: entry.name,
            agent: entry.agent,
            role: meta?.role ?? null,
            explicitParentKey,
            nativeParentKey,
            state: 'ended',
            reason: entry.reason,
            now,
          }),
        )
        return
      }
      if (entry.state === 'disconnected' || entry.state === 'unavailable' || entry.state === 'unsupported') {
        summaries.push(
          emptyFederatedSummary({
            sessionKey,
            sessionId: entry.session,
            provider: 'herdr',
            client: entry.agent,
            host: entry.host,
            name: entry.name,
            agent: entry.agent,
            role: meta?.role ?? null,
            explicitParentKey,
            nativeParentKey,
            state: 'unreachable',
            reason: entry.reason,
            now,
          }),
        )
        recordDegraded('herdr', entry.host, entry.reason, sessionKey)
        return
      }

      try {
        const current = await currentView(0, binding, false, '', undefined, false)
        if (!current) throw new Error('The Inbox is unavailable.')
        expectedDigests.set(sessionKey, current.versions)
        const isReadOnly =
          process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2'
            ? !current.canPublish || current.envelope.remoteProtocol !== 2
            : entry.readOnly
        if (isReadOnly) readOnlyKeys.add(sessionKey)
        summaries.push(
          sessionSummaryOf({
            sessionKey,
            sessionId: entry.session,
            provider: 'herdr',
            client: entry.agent,
            host: entry.host,
            name: entry.name,
            project: current.projectFolder,
            agent: current.envelope.agent,
            role: meta?.role ?? undefined,
            explicitParentKey,
            nativeParentKey,
            writtenAt: current.envelope.writtenAt || now,
            session: current.session,
            view: current.view,
            openDialog: current.openDialog ?? null,
            canFocus: false,
            remoteActions: current.envelope.remoteActions ?? [],
          }),
        )
      } catch (error) {
        const why = error instanceof Error ? error.message : 'The Inbox could not be read.'
        summaries.push(
          emptyFederatedSummary({
            sessionKey,
            sessionId: entry.session,
            provider: 'herdr',
            client: entry.agent,
            host: entry.host,
            name: entry.name,
            agent: entry.agent,
            role: meta?.role ?? null,
            explicitParentKey,
            nativeParentKey,
            state: 'unreachable',
            reason: why,
            now,
          }),
        )
        recordDegraded('herdr', entry.host, why, sessionKey)
      }
    }),
    desktopDirectory()
      .then(async desktop => {
        await Promise.all(
          desktop.entries.map(async entry => {
            knownSessionIds.add(entry.session)
            const binding: HostBinding | null = await desktopBinding(entry.id)
            if (!binding) return
            const sessionKey = sessionKeyOf('codex-desktop', entry.host, entry.session)
            idByKey.set(sessionKey, entry.id)
            if (entry.state === 'disconnected' || entry.state === 'unavailable') {
              summaries.push(
                emptyFederatedSummary({
                  sessionKey,
                  sessionId: entry.session,
                  provider: 'codex-desktop',
                  client: 'codex',
                  host: entry.host,
                  name: entry.name,
                  agent: entry.agent,
                  role: 'standalone',
                  explicitParentKey: null,
                  nativeParentKey: null,
                  state: 'unreachable',
                  reason: entry.reason,
                  now,
                }),
              )
              recordDegraded('codex-desktop', entry.host, entry.reason, sessionKey)
              return
            }
            try {
              const current = await currentView(0, binding, false, '', undefined, false)
              if (!current) throw new Error('The desktop Inbox is unavailable.')
              expectedDigests.set(sessionKey, current.versions)
              if (!current.canPublish) readOnlyKeys.add(sessionKey)
              summaries.push(
                sessionSummaryOf({
                  sessionKey,
                  sessionId: entry.session,
                  provider: 'codex-desktop',
                  client: 'codex',
                  host: entry.host,
                  name: entry.name,
                  project: current.projectFolder,
                  agent: current.envelope.agent,
                  role: 'standalone',
                  explicitParentKey: null,
                  nativeParentKey: null,
                  writtenAt: current.envelope.writtenAt || now,
                  session: current.session,
                  view: current.view,
                  openDialog: current.openDialog ?? null,
                  canFocus: false,
                  remoteActions: current.envelope.remoteActions ?? [],
                }),
              )
            } catch (error) {
              const why = error instanceof Error ? error.message : 'The desktop Inbox could not be read.'
              summaries.push(
                emptyFederatedSummary({
                  sessionKey,
                  sessionId: entry.session,
                  provider: 'codex-desktop',
                  client: 'codex',
                  host: entry.host,
                  name: entry.name,
                  agent: entry.agent,
                  role: 'standalone',
                  explicitParentKey: null,
                  nativeParentKey: null,
                  state: 'unreachable',
                  reason: why,
                  now,
                }),
              )
              recordDegraded('codex-desktop', entry.host, why, sessionKey)
            }
          }),
        )
      })
      .catch(error => {
        const why = error instanceof Error ? error.message : 'Desktop sessions unavailable.'
        recordDegraded('codex-desktop', 'desktop', why, 'codex-desktop:desktop:error')
      }),
    bridgeLocalProvider
      .list()
      .then(({ summaries: local }) => {
        localSummaries.push(...local)
      })
      .catch(error => {
        const why = error instanceof Error ? error.message : 'Local sessions unavailable.'
        recordDegraded('local', 'local', why, 'local:local:error')
      }),
  ])

  for (const s of localSummaries) {
    if (knownSessionIds.has(s.sessionId)) continue
    idByKey.set(s.sessionKey, localCatalogId(s.sessionKey))
    const resolvedParent = resolveParent(s.explicitParentKey, undefined)
    summaries.push(resolvedParent ? { ...s, explicitParentKey: resolvedParent } : s)
  }

  const degraded: DegradedSource[] = [...degradedBySource.values()].map(info => ({
    provider: info.provider,
    host: info.host,
    why: info.why,
    since: info.since,
    affectedSessionKeys: info.keys,
  }))

  const { view, actions } = projectScopedSnapshot({
    scopeId: opts.scopeId,
    summaries,
    degraded,
    mode: opts.mode,
    folds: opts.folds,
    localHost: hostname(),
    now,
    idOfSessionKey: k => idByKey.get(k) ?? localCatalogId(k),
    isReadOnlySession: s => readOnlyKeys.has(s.sessionKey),
    expectedDigestOf: (key, rowId) => expectedDigests.get(key)?.get(rowId),
  })
  registerScopedActions(actions)
  return view
}
