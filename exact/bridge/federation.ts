import type { SessionKey, SessionState, SessionSummary } from '../../core/domain/session-tree'
import { sessionKeyOf } from '../../core/domain/session-tree'
import { parentClaims, type ParentClaims } from '../../core/remote/session-parent'
import { sessionSummaryOf } from '../../core/remote/summary'
import type { Unreadable } from '../../core/remote/unreadable'
import { SPACE_LABEL, spaceOn } from '../../core/remote/herdr-labels'
import { isQuiet, type DegradedSource, type LastRead, type ScopedUnavailableCause } from '../../core/view/degraded'
import { settledRowsOf } from '../../core/view/scoped-settled'
import type { Result } from '../app.contract'
import { SessionLeftError, type HostBinding, type SessionBinding } from './binding'
import type { Terminal } from './core'
import { desktopBinding, desktopDirectory, desktopKeyOf, desktopSource, type NeverRead } from './desktop'
import { emptyFederatedSummary } from './empty-summary'
import { keyOf } from './last-read'
import { lateReads } from './late-reads'
import { bridgeLocalProvider, localCatalogId } from './local-sessions'
import { macName } from './mac-name'
import { onePerSession } from './one-per-session'
import { ownRowsOf, type OwnRow } from './scoped-actions'
import type { OwnPoints } from './scoped-points'
import type { SettledSource } from './scoped-settled'
import { withParents, type HerdrMember } from './session-parents'
import { MissingInbox, UnreadableInbox } from './read-inbox'
import { HostUnreachableError } from './remote'
import { currentView, isReadFailed, type CurrentView } from './view'
import { hasFileHere, lastKnownOf, readWithoutHerdr } from './without-herdr'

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
function compareDirectoryEntries(a: DirectoryEntry, b: DirectoryEntry): number {
  const rankDiff = entrySortRank(a) - entrySortRank(b)
  if (rankDiff !== 0) return rankDiff
  if (a.asks !== b.asks) return b.asks - a.asks
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

/** The entries in the order the list shows them, each marked when two or more of `counted` have its name. */
export function listedEntries(
  entries: readonly Omit<DirectoryEntry, 'duplicate'>[],
  counted: readonly { name: string }[] = entries,
): DirectoryEntry[] {
  const counts = new Map<string, number>()
  for (const { name } of counted) counts.set(name, (counts.get(name) ?? 0) + 1)

  return entries
    .map(entry => ({ ...entry, duplicate: (counts.get(entry.name) ?? 0) > 1 }))
    .sort(compareDirectoryEntries)
}

/**
 * Grace window for a newly opened Herdr terminal whose agent has not written its first published Inbox file yet.
 * Sessions within this window that were never previously read and have matching app homes stay unread without a warning
 * banner; older, previously read, or mismatched-home missing files raise a `'missing'` degraded notice.
 */
export const NEW_SESSION_GRACE_MS = 30_000

export type HerdrCatalogEntry = {
  binding: SessionBinding
  entry: Omit<DirectoryEntry, 'duplicate'>
  unreadable?: Unreadable
  unavailable?: ScopedUnavailableCause
  missing?: boolean
  hadReadable?: boolean
  createdMs?: number
  homeMismatch?: boolean
  /** False for an agent whose terminal has no `inbox.session` label. All leaves it out, as the Herdr pane does. */
  hasInbox?: boolean
  /** What waits for the person's next message, as `unsentWords` gives it. */
  unsent?: string | null
}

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

/** What a summary takes from a session's file as it was read. */
const readParts = (
  {
    envelope,
    projectFolder,
    session,
    openDialog,
  }: Pick<CurrentView, 'projectFolder' | 'session' | 'openDialog'> & {
    envelope: Pick<CurrentView['envelope'], 'agent' | 'writtenAt' | 'remoteActions'>
  },
  now: number,
) => ({
  ...{ project: projectFolder, agent: envelope.agent, writtenAt: envelope.writtenAt || now, session },
  ...{ openDialog: openDialog ?? null, canFocus: false, remoteActions: envelope.remoteActions ?? [] },
})

/** A session as its page shows it, and how far its computer's clock was ahead of this one at the read. */
type OwnPage = { current: CurrentView; aheadBy: number }

async function readOwnPage(binding: HostBinding): Promise<OwnPage> {
  const current = await currentView(0, binding, false, '', undefined, false)
  if (!current) throw new Error('The Inbox is unavailable.')

  return { current, aheadBy: current.snapshot.serverNow - Date.now() }
}

const elsewhere = lateReads<OwnPage>()
const codexLists = lateReads<Awaited<ReturnType<typeof desktopDirectory>>>()

/** Says that a press changed the session `binding` reads, so no read from before it shows the row as it was. */
export const notePressedElsewhere = (binding: HostBinding): void => elsewhere.forget(keyOf(binding))

/** The sessions to read. `herdrEntries` lists the Herdr ones in the order the helper first found them. */
export type ListedSessions = {
  herdrEntries: ReadonlyMap<string, HerdrCatalogEntry>
  metaById: ReadonlyMap<string, HerdrMeta>
  terminals: readonly Terminal[]
  /** Herdr on this computer, until it has answered once. */
  herdrNeverRead?: readonly NeverRead[]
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
  const keepOwn = (key: SessionKey, { current, aheadBy }: OwnPage) => {
    const { view, viewAt, isClockKnown } = current
    if (isClockKnown) settledSources.set(key, { hasSettled: settledRowsOf(view).length > 0, viewAt, aheadBy })
    ownRows.set(key, ownRowsOf(current))
    const [points] = current.snapshot.points.sessions
    if (points) ownPoints.set(key, points)
  }
  const readOnlyKeys = new Set<SessionKey>()
  const notTakingPressesKeys = new Set<SessionKey>()
  const degradedBySource = new Map<string, Required<Omit<DegradedSource, 'called'>> & { called?: string }>()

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
    { lastRead, isShown = false }: { lastRead?: LastRead; isShown?: boolean },
  ) => {
    const key = `${source.provider}\0${source.host}\0${source.cause}`
    const known = degradedBySource.get(key) ?? {
      ...{ ...source, since: now },
      ...{ affectedSessionKeys: [], quietSessionKeys: [], shownSessionKeys: [] },
    }
    known.affectedSessionKeys.push(sessionKey)
    if (isQuiet(lastRead)) known.quietSessionKeys.push(sessionKey)
    if (isShown) known.shownSessionKeys.push(sessionKey)
    degradedBySource.set(key, known)
  }
  /** A source with no known session. The key it gets keeps it off every page but All sessions. */
  const addUnreadSource = (source: Pick<DegradedSource, 'provider' | 'host' | 'called'>, why: string) =>
    addDegraded({ ...source, cause: 'unreachable', why }, `${source.provider}:${source.host}:error`, {})
  const mac = await macName()
  for (const source of opts.herdrNeverRead ?? [])
    addUnreadSource({ provider: 'herdr', ...source }, 'Herdr has not answered yet.')

  const localSummaries: SessionSummary[] = []
  const readElsewhere = new Set<string>()
  const readOnItsOwn = (binding: HostBinding): Promise<OwnPage> => {
    const id = keyOf(binding)
    readElsewhere.add(id)
    return elsewhere.read(id, () => readOwnPage(binding))
  }
  await Promise.all([
    ...herdrEntries.map(async ([catalogId, catalogRecord]) => {
      const { binding, entry, unreadable, unavailable, missing, hasInbox } = catalogRecord
      if (hasInbox === false) return
      const sessionKey = herdrKeyOf(binding)
      const meta = opts.metaById.get(catalogId)
      idByKey.set(sessionKey, catalogId)

      const described = {
        ...{ sessionKey, sessionId: entry.session, provider: 'herdr', client: entry.agent, host: entry.host },
        ...{ name: entry.name, explicitParentKey: null, nativeParentKey: null },
      }
      const role = meta?.role ?? undefined
      const addWithoutRows = (state: SessionState, reason = '') =>
        summaries.push(
          emptyFederatedSummary({ ...described, agent: entry.agent, role: role ?? null, state, reason, now }),
        )

      const addSource = (
        cause: DegradedSource['cause'],
        why: string,
        read: { lastRead?: LastRead; isShown?: boolean },
      ) => {
        const isHerdrHere = cause === 'unreachable' && binding.machine === undefined
        const called = isHerdrHere ? { called: `Herdr on ${mac}` } : {}
        addDegraded({ provider: 'herdr', host: entry.host, cause, why, ...called }, sessionKey, read)
      }

      const addDegradedSession = async (cause: DegradedSource['cause'], why: string) => {
        addWithoutRows(cause === 'unreachable' ? 'unreachable' : 'idle', why)
        addSource(cause, why, { lastRead: await lastKnownOf(binding) })
      }

      /** Shows what the session's file holds while Herdr does not answer. Nothing can be sent there until it does. */
      const addWithoutHerdr = async (why: string) => {
        const fromFile = hasFileHere(binding) ? await readWithoutHerdr(binding).catch(() => null) : null
        if (fromFile === null) return addDegradedSession('unreachable', why)
        const { read, view, counts } = fromFile
        summaries.push(sessionSummaryOf({ ...described, role, ...readParts(read, now), view }))
        readOnlyKeys.add(sessionKey)
        if (counts === null) readFailedKeys.push(sessionKey)
        addSource('unreachable', why, { lastRead: counts ?? undefined, isShown: counts !== null })
      }

      const handleMissing = async (why: string) => {
        if (isNewUnwrittenSession(catalogRecord, now)) {
          addWithoutRows('idle')
          unreadSessionKeys.push(sessionKey)
          return
        }
        if (!catalogRecord.hadReadable && !catalogRecord.homeMismatch) withoutInboxKeys.push(sessionKey)
        await addDegradedSession('missing', why)
      }

      if (entry.state === 'ended') {
        readFailedKeys.push(sessionKey)
        addWithoutRows('ended', entry.reason)
        return
      }
      if (entry.state === 'disconnected') return addWithoutHerdr(entry.reason)
      if (unreadable !== undefined) return addDegradedSession(unreadable.cause, unreadable.why)
      if (missing) return handleMissing(entry.reason || 'session file is missing')
      if (unavailable !== undefined) return addDegradedSession(unavailable, entry.reason || unavailable)
      const isNotReadYet = entry.state === 'unavailable'
      if (isNotReadYet) return addWithoutHerdr(entry.reason)
      if (entry.state === 'unsupported')
        return addDegradedSession('read-failed', entry.reason || 'session is unavailable')

      try {
        const own = await (binding.machine ? readOnItsOwn(binding) : readOwnPage(binding))
        const { current } = own
        expectedDigests.set(sessionKey, current.versions)
        keepOwn(sessionKey, own)
        if (isReadFailed(current.view)) readFailedKeys.push(sessionKey)
        const isReadOnly =
          process.env.INBOX_EXPERIMENTAL_PROTOCOL === '2'
            ? !current.canPublish || current.envelope.remoteProtocol !== 2
            : entry.readOnly
        if (isReadOnly) readOnlyKeys.add(sessionKey)
        if (current.envelope.isNotTakingPresses) notTakingPressesKeys.add(sessionKey)
        summaries.push(sessionSummaryOf({ ...described, role, ...readParts(current, now), view: current.view }))
      } catch (error) {
        if (error instanceof UnreadableInbox) return addDegradedSession(error.unreadable.cause, error.unreadable.why)
        if (error instanceof MissingInbox) return handleMissing(error.message)
        if (error instanceof HostUnreachableError) return addDegradedSession('unreachable', error.message)
        const didHerdrFail = !(error instanceof SessionLeftError)
        if (didHerdrFail && hasFileHere(binding)) return addWithoutHerdr('Herdr did not answer.')
        await addDegradedSession('read-failed', 'could not read session')
      }
    }),
    codexLists
      .read('codex', desktopDirectory)
      .then(async desktop => {
        for (const { host, called } of desktop.neverRead)
          addUnreadSource({ provider: 'codex-desktop', host, called }, 'The Codex app has not answered yet.')
        await Promise.all(
          desktop.entries.map(async entry => {
            knownSessionIds.add(entry.session)
            const binding: HostBinding | null = await desktopBinding(entry.id)
            if (!binding) return
            const sessionKey = desktopKeyOf(entry)
            idByKey.set(sessionKey, entry.id)
            const { called, lastRead } = await desktopSource(entry.id)
            const described = {
              ...{ sessionKey, sessionId: entry.session, provider: 'codex-desktop', client: 'codex', host: entry.host },
              ...{ name: entry.name, role: 'standalone' as const, explicitParentKey: null, nativeParentKey: null },
            }
            const addWithoutRows = (state: SessionState, reason: string) =>
              summaries.push(emptyFederatedSummary({ ...described, agent: entry.agent, state, reason, now }))
            const addDegradedChat = (cause: 'unreachable' | 'read-failed', why: string) => {
              addWithoutRows(cause === 'unreachable' ? 'unreachable' : 'idle', why)
              const source = { provider: 'codex-desktop', host: entry.host, cause, why, called }
              addDegraded(source, sessionKey, { lastRead })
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
              const own = await readOnItsOwn(binding)
              const { current } = own
              expectedDigests.set(sessionKey, current.versions)
              keepOwn(sessionKey, own)
              if (isReadFailed(current.view)) readFailedKeys.push(sessionKey)
              if (!current.canPublish) readOnlyKeys.add(sessionKey)
              summaries.push(sessionSummaryOf({ ...described, ...readParts(current, now), view: current.view }))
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

  elsewhere.keepOnly(readElsewhere)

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
