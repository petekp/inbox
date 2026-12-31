import type { SessionKey, SessionRole, SessionState, SessionSummary } from '../../core/domain/session-tree'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { Unreadable } from '../../core/remote/unreadable'
import { isQuiet, type DegradedSource, type LastRead, type ScopedUnavailableCause } from '../../core/view/degraded'
import { SPACE_LABEL, spaceOn } from '../../core/remote/herdr-labels'
import { settledRowsOf } from '../../core/view/scoped-settled'
import type { SessionView } from '../../core/view/session-view'
import type { Result } from '../app.contract'
import type { HostBinding, SessionBinding } from './binding'
import type { Terminal } from './core'
import { desktopBinding, desktopDirectory, desktopSource } from './desktop'
import { bridgeLocalProvider, localCatalogId } from './local-sessions'
import { macName } from './mac-name'
import { onePerSession } from './one-per-session'
import { ownRowsOf, type OwnRow } from './scoped-actions'
import type { OwnPoints } from './scoped-points'
import type { SettledSource } from './scoped-settled'
import { withParents, type HerdrMember } from './session-parents'
import { MissingInbox, UnreadableInbox } from './read-inbox'
import { HostUnreachableError } from './remote'
import { currentView, type CurrentView } from './view'

type DirectoryEntry = Result<'loadSessions'>['entries'][number]
type HerdrMeta = ParentClaims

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
 * Grace window for a newly opened Herdr terminal whose agent has not written its first published Inbox file yet.
 * Sessions within this window that were never previously read and have matching app homes stay unread without a warning
 * banner; older, previously read, or mismatched-home missing files raise a `'missing'` degraded notice.
 */
export const NEW_SESSION_GRACE_MS = 30_000

type HerdrCatalogEntry = {
  binding: SessionBinding
  entry: Omit<DirectoryEntry, 'duplicate'>
  unreadable?: Unreadable
  unavailable?: ScopedUnavailableCause
  missing?: boolean
  hadReadable?: boolean
  lastRead?: LastRead
  createdMs?: number
  homeMismatch?: boolean
  /** False for an agent whose terminal has no `inbox.session` label. All leaves it out, as the Herdr pane does. */
  hasInbox?: boolean
}

/** Whether the session's host could not read its saved inbox, so the view lists no rows. */
const isReadFailed = ({ sync: { ledger } }: SessionView): boolean =>
  ledger.is === 'unavailable' && ledger.why === 'read-failed'

const herdrKeyOf = (binding: SessionBinding): SessionKey =>
  sessionKeyOf('herdr', binding.machine ?? 'local', binding.session || binding.terminal)

function isNewUnwrittenSession(
  record: Pick<HerdrCatalogEntry, 'hadReadable' | 'homeMismatch' | 'createdMs'>,
  now: number,
): boolean {
  return (
    !record.hadReadable &&
    !record.homeMismatch &&
    record.createdMs !== undefined &&
    now - record.createdMs < NEW_SESSION_GRACE_MS
  )
}

/** The sessions to read. `herdrEntries` lists the Herdr ones in the order the helper first found them. */
export type ListedSessions = {
  herdrEntries: ReadonlyMap<string, HerdrCatalogEntry>
  metaById: ReadonlyMap<string, HerdrMeta>
  terminals: readonly Terminal[]
}

/** Every listed session's summary, with what its own page says of its rows. */
export async function readSessions(opts: ListedSessions, now: number) {
  const discoveryOrder = new Map([...opts.herdrEntries.keys()].map((id, i) => [id, i]))
  const discoveryOrderOf = (catalogId: string) => discoveryOrder.get(catalogId) ?? 0
  const herdrEntries = onePerSession(
    opts.herdrEntries,
    ([, { binding }]) => herdrKeyOf(binding),
    ([, { entry }]) => entry.state,
    ([catalogId]) => discoveryOrderOf(catalogId),
  )
  const summaries: SessionSummary[] = []
  const unreadSessionKeys: SessionKey[] = []
  /** The sessions whose rows the view lacks: each one with a failed read, and each one that ended. */
  const readFailedKeys: SessionKey[] = []
  const withoutInboxKeys: SessionKey[] = []
  const idByKey = new Map<SessionKey, string>()
  const knownSessionIds = new Set<string>()
  const expectedDigests = new Map<SessionKey, Map<string, string>>()
  const ownRows = new Map<SessionKey, Map<string, OwnRow>>()
  const ownPoints = new Map<SessionKey, OwnPoints['session']>()
  /** Leaves out a session whose clock is unknown, since nothing then says how long ago a row of it settled. */
  const settledSources = new Map<SessionKey, SettledSource>()
  const keepOwn = (key: SessionKey, current: CurrentView) => {
    const { view, viewAt, snapshot, isClockKnown } = current
    const aheadBy = snapshot.serverNow - Date.now()
    if (isClockKnown) settledSources.set(key, { hasSettled: settledRowsOf(view).length > 0, viewAt, aheadBy })
    ownRows.set(key, ownRowsOf(current))
    const [points] = current.snapshot.points.sessions
    if (points) ownPoints.set(key, points)
  }
  const readOnlyKeys = new Set<SessionKey>()
  const notTakingPressesKeys = new Set<SessionKey>()
  const degradedBySource = new Map<string, DegradedSource & { quietSessionKeys: SessionKey[] }>()

  const herdrMembers = new Map<SessionKey, HerdrMember>()
  for (const [catalogId, { binding, entry }] of herdrEntries) {
    if (entry.session !== '') knownSessionIds.add(entry.session)
    const claims = opts.metaById.get(catalogId) ?? parentClaims(null)
    herdrMembers.set(herdrKeyOf(binding), {
      ...{ binding, claims, hasEnded: entry.state === 'ended', discoveryOrder: discoveryOrderOf(catalogId) },
    })
  }

  const addDegraded = (
    source: Pick<DegradedSource, 'provider' | 'host' | 'cause' | 'why' | 'called'>,
    sessionKey: SessionKey,
    lastRead: LastRead | undefined,
  ) => {
    const key = `${source.provider}\0${source.host}\0${source.cause}`
    const known = degradedBySource.get(key) ?? { ...source, since: now, affectedSessionKeys: [], quietSessionKeys: [] }
    known.affectedSessionKeys.push(sessionKey)
    if (isQuiet(lastRead)) known.quietSessionKeys.push(sessionKey)
    degradedBySource.set(key, known)
  }
  /** A source with no known session. The key it gets keeps it off every page but All sessions. */
  const addUnreadSource = (source: Pick<DegradedSource, 'provider' | 'host' | 'called'>, why: string) =>
    addDegraded({ ...source, cause: 'unreachable', why }, `${source.provider}:${source.host}:error`, undefined)
  const mac = await macName()

  const localSummaries: SessionSummary[] = []
  await Promise.all([
    ...herdrEntries.map(async ([catalogId, catalogRecord]) => {
      const { binding, entry, unreadable, unavailable, missing, hasInbox } = catalogRecord
      if (hasInbox === false) return
      const sessionKey = herdrKeyOf(binding)
      const meta = opts.metaById.get(catalogId)
      idByKey.set(sessionKey, catalogId)

      const idleSummary = () =>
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
        })

      const addDegradedSession = (cause: DegradedSource['cause'], why: string) => {
        summaries.push(idleSummary())
        addDegraded({ provider: 'herdr', host: entry.host, cause, why }, sessionKey, catalogRecord.lastRead)
      }

      const addUnreachable = (why: string) => {
        const called = binding.machine === undefined ? { called: `Herdr on ${mac}` } : {}
        const source = { provider: 'herdr', host: entry.host, cause: 'unreachable' as const, why, ...called }
        addDegraded(source, sessionKey, catalogRecord.lastRead)
      }

      const handleMissing = (why: string) => {
        if (isNewUnwrittenSession(catalogRecord, now)) {
          summaries.push(idleSummary())
          unreadSessionKeys.push(sessionKey)
          return
        }
        if (!catalogRecord.hadReadable && !catalogRecord.homeMismatch) withoutInboxKeys.push(sessionKey)
        addDegradedSession('missing', why)
      }

      if (entry.state === 'ended') {
        readFailedKeys.push(sessionKey)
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
        addUnreachable(entry.reason)
        return
      }
      if (unreadable !== undefined) {
        addDegradedSession(unreadable.cause, unreadable.why)
        return
      }
      if (missing) {
        handleMissing(entry.reason || 'session file is missing')
        return
      }
      if (unavailable !== undefined) {
        addDegradedSession(unavailable, entry.reason || unavailable)
        return
      }
      if (entry.state === 'unsupported' || entry.state === 'unavailable') {
        addDegradedSession('read-failed', entry.reason || 'session is unavailable')
        return
      }

      try {
        const current = await currentView(0, binding, false, '', undefined, false)
        if (!current) throw new Error('The Inbox is unavailable.')
        expectedDigests.set(sessionKey, current.versions)
        keepOwn(sessionKey, current)
        if (isReadFailed(current.view)) readFailedKeys.push(sessionKey)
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
          addDegradedSession(error.unreadable.cause, error.unreadable.why)
          return
        }
        if (error instanceof MissingInbox) {
          handleMissing(error.message)
          return
        }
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
          addUnreachable(error.message)
          return
        }
        addDegradedSession('read-failed', 'could not read session')
      }
    }),
    desktopDirectory()
      .then(async desktop => {
        for (const { host, called } of desktop.neverRead)
          addUnreadSource({ provider: 'codex-desktop', host, called }, 'The Codex app has not answered yet.')
        await Promise.all(
          desktop.entries.map(async entry => {
            knownSessionIds.add(entry.session)
            const binding: HostBinding | null = await desktopBinding(entry.id)
            if (!binding) return
            const sessionKey = sessionKeyOf('codex-desktop', entry.host, entry.session)
            idByKey.set(sessionKey, entry.id)
            const { called, lastRead } = await desktopSource(entry.id)
            const addWithoutRows = (state: SessionState, reason: string) =>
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
                  state,
                  reason,
                  now,
                }),
              )
            const addDegradedChat = (cause: 'unreachable' | 'read-failed', why: string) => {
              addWithoutRows(cause === 'unreachable' ? 'unreachable' : 'idle', why)
              const source = { provider: 'codex-desktop', host: entry.host, cause, why, called }
              addDegraded(source, sessionKey, lastRead)
            }
            if (entry.state === 'ended') {
              readFailedKeys.push(sessionKey)
              addWithoutRows('ended', entry.reason)
              return
            }
            if (entry.state === 'disconnected') {
              addDegradedChat('unreachable', entry.reason)
              return
            }
            if (entry.state === 'unavailable') {
              addDegradedChat('read-failed', entry.reason)
              return
            }
            try {
              const current = await currentView(0, binding, false, '', undefined, false)
              if (!current) throw new Error('The desktop Inbox is unavailable.')
              expectedDigests.set(sessionKey, current.versions)
              keepOwn(sessionKey, current)
              if (isReadFailed(current.view)) readFailedKeys.push(sessionKey)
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
              addDegradedChat(
                'read-failed',
                error instanceof Error ? error.message : 'The desktop Inbox could not be read.',
              )
            }
          }),
        )
      })
      .catch(error => {
        const why = error instanceof Error ? error.message : 'Desktop sessions unavailable.'
        addUnreadSource({ provider: 'codex-desktop', host: 'desktop', called: `the Codex app on ${mac}` }, why)
      }),
    bridgeLocalProvider
      .list()
      .then(({ summaries: local }) => {
        localSummaries.push(...local)
      })
      .catch(error => {
        const why = error instanceof Error ? error.message : 'Local sessions unavailable.'
        addUnreadSource({ provider: 'local', host: 'local', called: `the sessions saved on ${mac}` }, why)
      }),
  ])

  for (const s of localSummaries) {
    if (knownSessionIds.has(s.sessionId)) continue
    idByKey.set(s.sessionKey, localCatalogId(s.sessionKey))
    summaries.push(s)
  }

  const placed = withParents(summaries, key => herdrMembers.get(key), opts.terminals)

  const degraded = [...degradedBySource.values()]
  const labelsOf = new Map(opts.terminals.map(t => [t.address, t.labels]))

  return {
    /** When the read began, so nothing later is known to be missing from it. */
    startedAt: now,
    summaries: placed,
    degraded,
    unreadSessionKeys,
    readFailedKeys,
    withoutInboxKeys,
    herdrHomes: herdrEntries.map(([, { binding }]) => binding.localAppHome ?? binding.appHome),
    idOfSessionKey: (k: SessionKey) => idByKey.get(k) ?? localCatalogId(k),
    isReadOnlySession: (s: SessionSummary) => readOnlyKeys.has(s.sessionKey),
    isNotTakingPresses: (key: SessionKey) => notTakingPressesKeys.has(key),
    expectedDigestOf: (key: SessionKey, rowId: string) => expectedDigests.get(key)?.get(rowId),
    ownRowOf: (key: SessionKey, rowId: string) => ownRows.get(key)?.get(rowId),
    ownPointsIn: (key: SessionKey) => ownPoints.get(key),
    settledSources,
    /** The Space of the sidebar that a session's terminal is in, or null. */
    spaceOf: (key: SessionKey) => {
      const { binding } = herdrMembers.get(key) ?? {}
      const space = binding && labelsOf.get(binding.terminal)?.[SPACE_LABEL]
      return space ? spaceOn(binding.machine ?? null, space) : null
    },
  }
}
