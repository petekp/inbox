import { hostname } from 'node:os'
import type { SessionKey, SessionRole, SessionState, SessionSummary } from '../../core/domain/session-tree'
import { herdrSessionTitle, sessionDisplayName, sessionKeyOf } from '../../core/domain/session-tree'
import {
  addressesOf,
  domainCoordinatorFinder,
  parentClaims,
  sessionParent,
  type ParentClaims,
} from '../../core/remote/session-parent'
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
type HerdrMeta = ParentClaims

function entrySortRank(entry: Pick<DirectoryEntry, 'state' | 'asks'>): number {
  if (entry.state === 'ended') return 4
  if (entry.asks > 0) return 0
  if (entry.state === 'waiting') return 1
  if (entry.state === 'working') return 2
  return 3
}

const standInRank = (state: DirectoryEntry['state']): number =>
  state === 'ended' ? 2 : state === 'disconnected' || state === 'unavailable' || state === 'unsupported' ? 1 : 0

/**
 * One entry per session key. A catalog id includes the terminal, so a session resumed in a new terminal also keeps its
 * ended entry in the old one. The entry that can still answer stands for the session: a live one before an unreachable
 * one before an ended one, and the first listed among equals.
 */
export function onePerSession<E>(
  entries: Iterable<E>,
  keyOf: (entry: E) => SessionKey,
  stateOf: (entry: E) => DirectoryEntry['state'],
): E[] {
  const kept = new Map<SessionKey, E>()
  for (const entry of entries) {
    const key = keyOf(entry)
    const held = kept.get(key)
    if (held === undefined || standInRank(stateOf(entry)) < standInRank(stateOf(held))) kept.set(key, entry)
  }
  return [...kept.values()]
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

export function emptyFederatedSummary(o: {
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
  state: SessionState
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

/**
 * A session a parent claim can name: its key, its full session key, and for a Herdr terminal, its session and the
 * address it holds. A session that ended holds no address, since its terminal may now run another session.
 */
export type ParentCandidate<K> = {
  key: K
  sessionKey: SessionKey
  herdr: { address: string | null; session: string } | null
}

/** A Herdr catalog entry as a parent candidate, keyed by `key`. */
export function herdrCandidate<K>(key: K, binding: SessionBinding, hasEnded: boolean): ParentCandidate<K> {
  return {
    key,
    sessionKey: sessionKeyOf('herdr', binding.machine ?? 'local', binding.session),
    herdr: { address: hasEnded ? null : binding.terminal, session: binding.session },
  }
}

/**
 * Finds the session a parent claim `ref` names, the same way for the Fleet picker and the opened Fleet. A full session
 * key names the session with that key only. A bare one names a Herdr terminal by its address, trying the addresses
 * `addressesOf` gives a label on `machine`, else a Herdr terminal by its session id.
 */
export function parentFinder<K>(candidates: readonly ParentCandidate<K>[]) {
  const byKey = new Map<string, K>()
  const byAddress = new Map<string, K>()
  const bySession = new Map<string, K>()
  for (const c of candidates) {
    byKey.set(c.sessionKey, c.key)
    if (c.herdr === null) continue
    if (c.herdr.address !== null) byAddress.set(c.herdr.address, c.key)
    bySession.set(c.herdr.session, c.key)
  }
  return (ref: string, machine: string | null, from: 'label' | 'herdr', herdrParent: string | null): K | null => {
    if (ref.includes(':')) return byKey.get(ref) ?? null
    const addresses = from === 'label' ? addressesOf(ref, machine, herdrParent) : [ref]
    const byItsAddress = addresses.map(a => byAddress.get(a)).find(key => key !== undefined)
    return byItsAddress ?? bySession.get(ref) ?? null
  }
}

/**
 * The running Herdr coordinators that name a `fleet.domain`, by session key, in the order Herdr lists their terminals
 * in `terminals`. The Herdr look takes them in that order, and `domainCoordinatorFinder` picks the last one, so the
 * Fleet picker and the opened Fleet pass the same list and agree on a domain's coordinator.
 */
export function herdrDomainCoordinators(
  herdr: readonly { catalogId: string; binding: SessionBinding; hasEnded: boolean }[],
  metaById: ReadonlyMap<string, HerdrMeta>,
  terminals: readonly Terminal[],
): { key: SessionKey; machine: string; domain: string }[] {
  const position = new Map(terminals.map((t, i) => [t.address, i]))
  const listed = (binding: SessionBinding) => position.get(binding.terminal) ?? terminals.length
  return [...herdr]
    .sort((a, b) => listed(a.binding) - listed(b.binding))
    .flatMap(({ catalogId, binding, hasEnded }) => {
      const meta = metaById.get(catalogId)
      const machine = binding.machine ?? 'local'
      return !hasEnded && meta?.role === 'coordinator' && meta.domain !== null
        ? [{ key: sessionKeyOf('herdr', machine, binding.session), machine, domain: meta.domain }]
        : []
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
  const herdrEntries = onePerSession(
    opts.herdrEntries,
    ([, { binding }]) => sessionKeyOf('herdr', binding.machine ?? 'local', binding.session),
    ([, { entry }]) => entry.state,
  )
  const summaries: SessionSummary[] = []
  const idByKey = new Map<SessionKey, string>()
  const knownSessionIds = new Set<string>()
  const expectedDigests = new Map<SessionKey, Map<string, string>>()
  const readOnlyKeys = new Set<SessionKey>()
  const notTakingPressesKeys = new Set<SessionKey>()
  const degradedBySource = new Map<
    string,
    { provider: SessionSummary['provider']; host: string; since: number; why: string; keys: SessionKey[] }
  >()

  const herdrCandidates: ParentCandidate<SessionKey>[] = []
  for (const [, { binding, entry }] of herdrEntries) {
    knownSessionIds.add(entry.session)
    const key = sessionKeyOf('herdr', binding.machine ?? 'local', binding.session)
    herdrCandidates.push(herdrCandidate(key, binding, entry.state === 'ended'))
  }
  const herdrList = herdrEntries.map(([catalogId, { binding, entry }]) => {
    return { catalogId, binding, hasEnded: entry.state === 'ended' }
  })
  const domainCoordinator = domainCoordinatorFinder(herdrDomainCoordinators(herdrList, opts.metaById, opts.terminals))
  const herdrClaims = new Map<SessionKey, { claims: ParentClaims; machine: string | undefined }>()
  const findHerdrParent = parentFinder(herdrCandidates)

  const recordDegraded = (provider: SessionSummary['provider'], host: string, why: string, sessionKey: SessionKey) => {
    const key = `${provider}\0${host}`
    const prev = degradedBySource.get(key)
    if (!prev)
      degradedBySource.set(key, { provider, host, since: now, why: why || 'Host disconnected.', keys: [sessionKey] })
    else prev.keys.push(sessionKey)
  }

  const localSummaries: SessionSummary[] = []
  await Promise.all([
    ...herdrEntries.map(async ([catalogId, { binding, entry }]) => {
      const sessionKey = sessionKeyOf('herdr', binding.machine ?? 'local', binding.session)
      const meta = opts.metaById.get(catalogId)
      const claims = meta ?? parentClaims(null)
      herdrClaims.set(sessionKey, { claims, machine: binding.machine })
      const nativeParentKey = claims.herdr
        ? findHerdrParent(claims.herdr, binding.machine ?? null, 'herdr', null)
        : null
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
            explicitParentKey: null,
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
            explicitParentKey: null,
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
        if (current.envelope.isNotTakingPresses) notTakingPressesKeys.add(sessionKey)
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
            explicitParentKey: null,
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
            explicitParentKey: null,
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
    summaries.push(s)
  }

  const findParent = parentFinder([
    ...herdrCandidates,
    ...summaries
      .filter(s => !herdrClaims.has(s.sessionKey))
      .map(s => ({ key: s.sessionKey, sessionKey: s.sessionKey, herdr: null })),
  ])
  const placed = summaries.map(s => {
    const herdr = herdrClaims.get(s.sessionKey)
    if (!herdr) {
      const resolvedParent = s.explicitParentKey ? findParent(s.explicitParentKey, null, 'label', null) : null
      return resolvedParent ? { ...s, explicitParentKey: resolvedParent } : s
    }
    const { claims, machine } = herdr
    const parent = sessionParent(
      claims,
      (ref, from) => findParent(ref, machine ?? null, from, claims.herdr),
      domain => domainCoordinator(domain, machine ?? 'local'),
      s.sessionKey,
    )
    return { ...s, explicitParentKey: parent !== null && parent.from !== 'herdr' ? parent.key : null }
  })

  const degraded: DegradedSource[] = [...degradedBySource.values()].map(info => ({
    provider: info.provider,
    host: info.host,
    cause: 'unreachable',
    why: info.why,
    since: info.since,
    affectedSessionKeys: info.keys,
  }))

  const { view, actions } = projectScopedSnapshot({
    scopeId: opts.scopeId,
    summaries: placed,
    degraded,
    mode: opts.mode,
    folds: opts.folds,
    localHost: hostname(),
    now,
    idOfSessionKey: k => idByKey.get(k) ?? localCatalogId(k),
    isReadOnlySession: s => readOnlyKeys.has(s.sessionKey),
    isNotTakingPresses: key => notTakingPressesKeys.has(key),
    expectedDigestOf: (key, rowId) => expectedDigests.get(key)?.get(rowId),
  })
  registerScopedActions(actions)
  return view
}
