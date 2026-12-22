import { hostname } from 'node:os'
import type { SessionKey, SessionRole, SessionState, SessionSummary } from '../../core/domain/session-tree'
import { herdrSessionTitle, sessionDisplayName, sessionKeyOf } from '../../core/domain/session-tree'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { Unreadable } from '../../core/remote/unreadable'
import type { DegradedSource } from '../../core/view/degraded'
import type { Result } from '../app.contract'
import type { HostBinding, SessionBinding } from './binding'
import type { Terminal } from './core'
import { desktopBinding, desktopDirectory } from './desktop'
import { bridgeLocalProvider, localCatalogId } from './local-sessions'
import { projectScopedSnapshot, registerScopedActions } from './scoped-view'
import { withParents, type HerdrMember } from './session-parents'
import { MissingInbox, UnreadableInbox } from './read-inbox'
import { HostUnreachableError } from './remote'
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
 * one before an ended one, and among equals the one `discoveryOrderOf` puts last, the one the helper found last.
 */
export function onePerSession<E>(
  entries: Iterable<E>,
  keyOf: (entry: E) => SessionKey,
  stateOf: (entry: E) => DirectoryEntry['state'],
  discoveryOrderOf: (entry: E) => number,
): E[] {
  const kept = new Map<SessionKey, E>()
  for (const entry of entries) {
    const key = keyOf(entry)
    const held = kept.get(key)
    const rank = held === undefined ? 0 : standInRank(stateOf(entry)) - standInRank(stateOf(held))
    const isLater = held !== undefined && discoveryOrderOf(entry) > discoveryOrderOf(held)
    if (held === undefined || rank < 0 || (rank === 0 && isLater)) kept.set(key, entry)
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

/** The opened Fleet. `herdrEntries` lists the Herdr sessions in the order the helper first found them. */
export async function federatedScopedView(opts: {
  scopeId: string
  mode: 'mobile' | 'desktop'
  herdrEntries: ReadonlyMap<
    string,
    { binding: SessionBinding; entry: Omit<DirectoryEntry, 'duplicate'>; unreadable?: Unreadable }
  >
  metaById: ReadonlyMap<string, HerdrMeta>
  terminals: readonly Terminal[]
  folds?: readonly string[]
  now?: number
}): Promise<Result<'loadInbox'>> {
  const now = opts.now ?? Date.now()
  const discoveryOrder = new Map([...opts.herdrEntries.keys()].map((id, i) => [id, i]))
  const discoveryOrderOf = (catalogId: string) => discoveryOrder.get(catalogId) ?? 0
  const herdrEntries = onePerSession(
    opts.herdrEntries,
    ([, { binding }]) => sessionKeyOf('herdr', binding.machine ?? 'local', binding.session),
    ([, { entry }]) => entry.state,
    ([catalogId]) => discoveryOrderOf(catalogId),
  )
  const summaries: SessionSummary[] = []
  const idByKey = new Map<SessionKey, string>()
  const knownSessionIds = new Set<string>()
  const expectedDigests = new Map<SessionKey, Map<string, string>>()
  const readOnlyKeys = new Set<SessionKey>()
  const notTakingPressesKeys = new Set<SessionKey>()
  const degradedBySource = new Map<string, DegradedSource>()

  const herdrMembers = new Map<SessionKey, HerdrMember>()
  for (const [catalogId, { binding, entry }] of herdrEntries) {
    knownSessionIds.add(entry.session)
    const claims = opts.metaById.get(catalogId) ?? parentClaims(null)
    herdrMembers.set(sessionKeyOf('herdr', binding.machine ?? 'local', binding.session), {
      ...{ binding, claims, hasEnded: entry.state === 'ended', discoveryOrder: discoveryOrderOf(catalogId) },
    })
  }

  const addDegraded = (source: Omit<DegradedSource, 'affectedSessionKeys' | 'since'>, sessionKey: SessionKey) => {
    const key = `${source.provider}\0${source.host}\0${source.cause}`
    const prev = degradedBySource.get(key)
    if (!prev) degradedBySource.set(key, { ...source, since: now, affectedSessionKeys: [sessionKey] })
    else prev.affectedSessionKeys.push(sessionKey)
  }
  const recordDegraded = (provider: SessionSummary['provider'], host: string, why: string, sessionKey: SessionKey) =>
    addDegraded({ provider, host, cause: 'unreachable', why: why || 'Host disconnected.' }, sessionKey)

  const localSummaries: SessionSummary[] = []
  await Promise.all([
    ...herdrEntries.map(async ([catalogId, { binding, entry, unreadable }]) => {
      const sessionKey = sessionKeyOf('herdr', binding.machine ?? 'local', binding.session)
      const meta = opts.metaById.get(catalogId)
      idByKey.set(sessionKey, catalogId)

      const addUnreadable = (cause: Unreadable) => {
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
            nativeParentKey: null,
            state: 'idle',
            reason: '',
            now,
          }),
        )
        addDegraded({ provider: 'herdr', host: entry.host, ...cause }, sessionKey)
      }

      if (entry.state === 'unavailable' && unreadable !== undefined) {
        addUnreadable(unreadable)
        return
      }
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
            nativeParentKey: null,
            state: 'ended',
            reason: entry.reason,
            now,
          }),
        )
        return
      }
      if (entry.state === 'unsupported' || entry.state === 'unavailable') return
      if (entry.state === 'disconnected') {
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
            nativeParentKey: null,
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
        if (error instanceof UnreadableInbox) {
          addUnreadable(error.unreadable)
          return
        }
        if (error instanceof MissingInbox) return
        if (error instanceof HostUnreachableError) {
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
              nativeParentKey: null,
              state: 'unreachable',
              reason: error.message,
              now,
            }),
          )
          recordDegraded('herdr', entry.host, error.message, sessionKey)
          return
        }
        addUnreadable({ cause: 'read-failed', why: 'could not read session' })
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

  const placed = withParents(summaries, key => herdrMembers.get(key), opts.terminals)

  const { view, actions } = projectScopedSnapshot({
    scopeId: opts.scopeId,
    summaries: placed,
    degraded: [...degradedBySource.values()],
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
