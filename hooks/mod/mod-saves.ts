import { EMPTY_LOG, remoteCommandState, remoteReceipts, withLegacy } from '../../core/runtime/remote-command-state'
import type { ModCommandStore } from './mod-command-log'
import { followCommandRows, movedLegacyCommands } from '../../core/runtime/command-store'
import { remoteViewerReceipts } from '../../core/runtime/remote-viewers'
import type { Session, ViewerLeases } from '../../types'
import { KEPT_SESSIONS } from '../../core/domain/ledger'
import { dropUnreadSharedViews } from './mod-pr-shared'
import { type Changed, type ModSession, type Owner, type SavedRecord, sessionKey } from './mod-sessions'
import { sessionState, viewerLeases } from './mod-state'
import { isLockHeld, isStoreFull, largestKeys, type StoreVersions, whileLockHeld } from './mod-store'
import { emptySession, upgradeSession } from '../../core/view/session-files'
import { pruned } from '../../core/runtime/session-presses'
import { SESSION_VERSION } from '../../core/domain/session-version'

const savesBySession = new Map<string, Promise<void>>()
const prunedSaves = new Set<string>()
const savedRevisions = new Map<string, number>()
/** The conversations whose last save the store refused as full, so the drawn session is newer than the saved one. */
const refusedAsFull = new Set<string>()
/**
 * The most characters of PR views a saved session keeps, so the sessions every Claude Code session saves fit in the
 * engine store's 4 MiB together. A session that loads reads the PRs it lacks from GitHub again.
 */
export const SAVED_PR_VIEWS_MAX = 75_000

/**
 * `s` as the store keeps it: its PR views cut to `SAVED_PR_VIEWS_MAX` characters. Merged and closed PRs go first, then
 * the open PRs read longest ago.
 */
function forStore(s: Session): Session {
  const views = Object.entries(s.prViews.views).map(([ref, view]) => ({ ref, view, size: JSON.stringify(view).length }))
  let size = views.reduce((n, v) => n + v.size, 0)
  if (size <= SAVED_PR_VIEWS_MAX) return s
  const firstToGo = [...views].sort(
    (a, b) =>
      Number(a.view.state === 'OPEN') - Number(b.view.state === 'OPEN') ||
      (a.view.fetchedAt ?? 0) - (b.view.fetchedAt ?? 0),
  )
  const dropped = new Set<string>()
  for (const v of firstToGo) {
    if (size <= SAVED_PR_VIEWS_MAX) break
    dropped.add(v.ref)
    size -= v.size
  }
  const kept = views.filter(v => !dropped.has(v.ref)).map(v => [v.ref, v.view] as const)

  return { ...s, prViews: { ...s.prViews, views: Object.fromEntries(kept) } }
}

function track(id: string, write: Promise<void>) {
  savesBySession.set(id, write)
  void write
    .finally(() => {
      if (savesBySession.get(id) === write) savesBySession.delete(id)
    })
    .catch(() => undefined)
}

/** The engine calls a save makes: the store, the clock, the debug log and which conversations run. */
export type SaveEngine = {
  store: {
    get: (key: string) => Promise<unknown>
    set: (key: string, value: unknown) => Promise<void>
    delete: (key: string) => Promise<void>
    keys: () => Promise<string[]>
    /** The store's versioned calls, or null on Claude Code before 2.1.333. */
    versions: () => Promise<StoreVersions | null>
  }
  sleep: (ms: number) => Promise<void>
  now: () => Promise<number>
  after: (ms: number, fn: () => void) => { cancel: () => void }
  log: (text: string) => void
  /** The ids of the conversations running in any Claude Code process, or null when they cannot be told. */
  runningSessions: () => Promise<ReadonlySet<string> | null>
  /** A conversation's command log, whose `onChange` runs after each change it keeps. */
  commands?: (id: string, onChange?: () => unknown) => ModCommandStore
}

/** Deletes the saved sessions at `keys`, and the command logs of their conversations. */
async function deleteSaves(e: SaveEngine, keys: string[]) {
  await Promise.all(keys.map(key => whileLockHeld(e, () => e.store.delete(key))))
  const ids = keys.filter(key => key.startsWith('s:')).map(key => key.slice('s:'.length))
  await Promise.all(
    ids.map(id =>
      e
        .commands?.(id)
        .remove()
        .catch((error: unknown) =>
          e.log(`inbox: deleting the command log of session ${id} failed: ${errorText(error)}`),
        ),
    ),
  )
}

/**
 * A change to a saved session. It runs on the newest session each time its write is tried, and the last run's result
 * is what is written and returned. It never runs again once its write lands or is held.
 */
type Change = (s: Session) => Session | Promise<Session>

/** The wait before each background try of a held session. */
const HELD_RETRY_MS = 5_000
/** How long a held session keeps trying before it is dropped. */
const HELD_CAP_MS = 10 * 60_000

type Timer = { cancel: () => void }
/** A conversation's session that met a held lock through every retry, as its last change left it. */
type Held = { session: Session; savedAt: number; since: number; timer: Timer }

/** Each conversation off screen whose session is held. Every write and read of that session starts from it. */
const held = new Map<string, Held>()

/** For saving: the pane draws another conversation, so this one holds no rows and has no showing. */
const forSaving = (s: Session, now: number, leases: ViewerLeases): Session =>
  pruned({ ...s, heldRows: [], shownSince: null }, now, leases)

/**
 * Whether the store holds a newer save of `kept`'s conversation than the one it was changed from. Only a save of the
 * drawn session stamps a new `savedAt`, here or in another process.
 */
const isOvertaken = (kept: Held, saved: { session: SavedRecord | undefined }) => saved.session?.savedAt !== kept.savedAt

/** Drops `id`'s held session, since a newer save of the conversation landed. */
function dropOvertaken(e: SaveEngine, id: string) {
  dropHeldNow(id)
  e.log(`inbox: dropped the held session ${id}, since a newer save of it landed`)
}

/**
 * `id`'s session to change: the held one, unless a newer save of it landed, else the store's. Undefined when none is
 * saved, null when the store cannot read it and nothing is held.
 */
async function sessionToChange(e: SaveEngine, id: string) {
  const saved = await readSaved(e, id)
  const kept = held.get(id)
  if (kept && (!saved || !isOvertaken(kept, saved))) return { session: kept.session, savedAt: kept.savedAt }
  if (kept) dropOvertaken(e, id)
  if (!saved) return null

  return saved.session && { session: upgradeSession(saved.session), savedAt: saved.session.savedAt }
}

/**
 * Writes `s` to the store through `tries`. Command records an earlier build saved in it move to its command log
 * first, and the log follows what the saved session says about its commands.
 */
async function storeSession(
  e: SaveEngine,
  id: string,
  savedAt: number,
  s: Session,
  tries: (write: () => Promise<void>) => Promise<void>,
) {
  const store = e.commands?.(id)
  const saving = store ? await movedLegacyCommands(store, s, e.log) : s
  await setMakingRoom(e, sessionKey(id), { version: SESSION_VERSION, savedAt, ...forStore(saving) }, tries)
  if (store) await followCommandRows(store, id, saving, e.log)
}

function writeSaved(e: SaveEngine, id: string, savedAt: number, s: Session) {
  return storeSession(e, id, savedAt, s, write => write())
}

/**
 * Sets `key` through `tries`. When the store refuses the set as full, drops the shared PR views no fetch reads and
 * tries again. When it is still full, deletes the saved sessions of the conversations that have ended, oldest first,
 * until they free the value's size, and tries once more. A running conversation's saved session is never deleted. When
 * the set still fails as full, its error names the store's largest keys.
 */
async function setMakingRoom(
  e: SaveEngine,
  key: string,
  value: unknown,
  tries: (write: () => Promise<void>) => Promise<void>,
) {
  const set = () => tries(() => e.store.set(key, value))
  try {
    return await set()
  } catch (error) {
    if (!isStoreFull(error)) throw error
    if (await dropUnreadSharedViews(e)) {
      try {
        return await set()
      } catch (again) {
        if (!isStoreFull(again)) throw again
      }
    }
    const isRoomMade = await dropEndedSaves(e, key, JSON.stringify(value).length).catch((dropError: unknown) => {
      e.log(`inbox: deleting ended sessions' saves to make room failed: ${errorText(dropError)}`)
      return false
    })
    if (!isRoomMade) throw await namedFull(e, error)
    await set().catch(async (last: unknown) => {
      throw isStoreFull(last) ? await namedFull(e, last) : last
    })
  }
}

/** `full`, with the store's largest keys after its message, so a log of a refused save says what grew. */
async function namedFull(e: SaveEngine, full: unknown): Promise<unknown> {
  const largest = await largestKeys(e.store).catch(() => '')

  return largest && full instanceof Error ? new Error(`${full.message}. Largest keys: ${largest}`) : full
}

/** A saved session's key, save time and size. Null when its save time cannot be read. */
async function savedAge(e: SaveEngine, key: string): Promise<{ key: string; savedAt: number; size: number } | null> {
  try {
    const saved = (await e.store.get(key)) as SavedRecord | undefined
    const isReadable = saved && Number.isFinite(saved.savedAt) && saved.ledger && typeof saved.ledger === 'object'

    return isReadable ? { key, savedAt: saved.savedAt, size: JSON.stringify(saved).length } : null
  } catch {
    return null
  }
}

/**
 * The saved sessions besides `keep` whose conversations are not running, and their count. With `running` null, only
 * `keep`'s conversation counts as running. `saves` are those whose save time can be read, oldest first.
 */
async function endedSaves(e: SaveEngine, keys: string[], keep: string, running: ReadonlySet<string> | null) {
  const ended = keys.filter(k => k.startsWith('s:') && k !== keep && !running?.has(k.slice('s:'.length)))
  const ages = await Promise.all(ended.map(k => savedAge(e, k)))
  const saves = ages.filter(age => age !== null).sort((a, b) => a.savedAt - b.savedAt || a.key.localeCompare(b.key))

  return { count: ended.length, saves }
}

/**
 * Deletes the saved sessions of ended conversations besides `keep`, oldest first, until they free `size` characters.
 * Deletes none when which conversations run cannot be told. Whether it deleted any.
 */
async function dropEndedSaves(e: SaveEngine, keep: string, size: number): Promise<boolean> {
  const running = await e.runningSessions()
  if (!running) return false
  const { saves } = await endedSaves(e, await e.store.keys(), keep, running)
  const dropped: string[] = []
  for (let freed = 0; freed < size && dropped.length < saves.length;) {
    const next = saves[dropped.length]!
    dropped.push(next.key)
    freed += next.size
  }
  await deleteSaves(e, dropped)
  if (dropped.length > 0) e.log(`inbox: the store was full, so it deleted ${dropped.length} ended sessions' saves`)

  return dropped.length > 0
}

/**
 * Deletes the oldest saved sessions of ended conversations beyond the newest `KEPT_SESSIONS`, and the `p:` keys. A
 * running conversation's saved session stays, and so does one whose save time cannot be read.
 */
async function pruneSaves(e: SaveEngine, keep: string) {
  const keys = await e.store.keys()
  const running = await e.runningSessions()
  if (!running) e.log('inbox: which sessions run could not be told, so the prune counts every other one as ended')
  const { count, saves } = await endedSaves(e, keys, keep, running)
  const stale = saves.slice(0, Math.max(0, count - KEPT_SESSIONS)).map(age => age.key)
  // `p:` keys held the last-session offer, which earlier builds saved per folder.
  await deleteSaves(e, [...stale, ...keys.filter(k => k.startsWith('p:'))])
}

/**
 * Changes a conversation's saved session, after its pending saves, and prunes it with `pruned`. A session the store
 * cannot read stays as it is. A write that meets a held lock through every retry holds the changed session, and the
 * result is what it will write.
 */
export function changeSaved(e: SaveEngine, id: string, change: Change): Promise<Changed> {
  sessionState.savedWrites++
  // The read, the change and the write run in the save queue, so two changes to one saved session cannot both
  // start from the same read.
  // A retry reads again, so it cannot write over a save another process made meanwhile.
  // While a session is held the lock was last seen held, so a write tries once and the timer tries again.
  const changed = sessionState.saving.then(async (): Promise<Changed> => {
    const nothing = (): Changed => ({ before: emptySession(), after: emptySession(), isDrawn: false })
    let result = nothing()
    let unwritten: { session: Session; savedAt: number } | null = null
    const tries = held.has(id)
      ? <T>(write: () => Promise<T>) => write()
      : <T>(write: () => Promise<T>) => whileLockHeld(e, write)
    try {
      await tries(async () => {
        result = nothing()
        unwritten = null
        const read = await sessionToChange(e, id)
        if (!read) return
        const after = await change(read.session)
        const leases = viewerLeases.peek(id)
        result = {
          before: read.session,
          after: after === read.session ? after : forSaving(after, await e.now(), leases),
          isDrawn: false,
        }
        if (result.after === read.session) return
        unwritten = { session: result.after, savedAt: read.savedAt }
        await writeSaved(e, id, read.savedAt, result.after)
        dropHeldNow(id)
      })
    } catch (error) {
      if (!isLockHeld(error)) throw error
      const toHold = unwritten as { session: Session; savedAt: number } | null
      if (toHold) await hold(e, id, toHold, error)
    }

    return result
  })
  const write = changed.then(() => undefined)
  sessionState.saving = write.catch(() => undefined)
  track(id, write)

  return changed
}

/** Holds `id`'s changed session, and starts the background tries when nothing was held. */
async function hold(e: SaveEngine, id: string, changed: { session: Session; savedAt: number }, error: unknown) {
  const kept = held.get(id)
  if (kept) {
    kept.session = changed.session
    return
  }
  const entry: Held = { ...changed, since: await e.now(), timer: { cancel: () => undefined } }
  entry.timer = e.after(HELD_RETRY_MS, () => retryHeld(e, id, entry))
  held.set(id, entry)
  e.log(`inbox: saving session ${id} waits for the store lock, and tries again in the background: ${errorText(error)}`)
}

function dropHeldNow(id: string) {
  held.get(id)?.timer.cancel()
  held.delete(id)
}

/** Tries once, in the save queue, to write `entry`. A failure tries again later, until `HELD_CAP_MS`. */
function retryHeld(e: SaveEngine, id: string, entry: Held) {
  const tried = sessionState.saving.then(async () => {
    if (held.get(id) !== entry) return
    try {
      const saved = await readSaved(e, id)
      if (!saved) throw new Error('the store could not read the session')
      if (isOvertaken(entry, saved)) return dropOvertaken(e, id)
      await writeSaved(e, id, entry.savedAt, entry.session)
      dropHeldNow(id)
      return
    } catch (error) {
      if ((await e.now()) - entry.since < HELD_CAP_MS) {
        entry.timer.cancel()
        entry.timer = e.after(HELD_RETRY_MS, () => retryHeld(e, id, entry))
        return
      }
      held.delete(id)
      e.log(`inbox: saving session ${id} failed after ${HELD_CAP_MS / 60_000} minutes: ${errorText(error)}`)
    }
  })
  const write = tried.catch(() => undefined)
  sessionState.saving = write
  track(id, write)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function logSaveFailure(e: SaveEngine, id: string, error: unknown) {
  e.log(`inbox: saving session ${id} failed: ${errorText(error)}`)
}

/**
 * Saves a conversation's session, once every earlier save has landed. A save older than one already resolved is
 * skipped. The first save of each conversation also prunes the saved sessions of ended conversations, with `pruneSaves`.
 * A save the store refuses as full, even once `setMakingRoom` has made what room it can, is logged and leaves
 * `isLastSaveRefused` true, so the drawn session goes on and its next save writes it whole.
 */
export function save(e: SaveEngine, owner: Owner, s: ModSession): Promise<void> {
  const generation = `${owner.id}:${owner.generation}`
  savedRevisions.set(generation, Math.max(savedRevisions.get(generation) ?? 0, s.revision))
  const { revision: _revision, ...session } = s
  const setAndPrune = Promise.all([sessionState.saving, e.now()]).then(async ([, savedAt]) => {
    if (s.revision < (savedRevisions.get(generation) ?? 0)) return
    await storeSession(e, owner.id, savedAt, session, write => whileLockHeld(e, write))
    refusedAsFull.delete(owner.id)
    // The drawn session was read with any held session of this conversation, so this save holds it too.
    dropHeldNow(owner.id)
    if (prunedSaves.has(generation)) return
    await pruneSaves(e, sessionKey(owner.id))
    prunedSaves.add(generation)
  })
  const write = setAndPrune.catch((error: unknown) => {
    // The session stays drawn, and the conversation's next save writes it whole.
    if (isStoreFull(error)) refusedAsFull.add(owner.id)
    else if (!isLockHeld(error)) throw error
    logSaveFailure(e, owner.id, error)
  })
  sessionState.saving = write.catch(() => undefined)
  track(owner.id, write)

  return write
}

/** Whether the store refused the conversation's last save as full, so a restart would lose its newest changes. */
export const isLastSaveRefused = (id: string) => refusedAsFull.has(id)

/** A conversation's saved session, or `{ session: undefined }` when none is saved. Null when the store cannot read it. */
export async function readSaved(e: SaveEngine, id: string): Promise<{ session: SavedRecord | undefined } | null> {
  try {
    return { session: (await e.store.get(sessionKey(id))) as SavedRecord | undefined }
  } catch {
    return null
  }
}

/**
 * A conversation's saved session, once its pending saves have landed. A held session is read as it will be saved,
 * unless a newer save of the conversation landed.
 */
export async function readSettled(e: SaveEngine, id: string): Promise<{ session: SavedRecord | undefined } | null> {
  await savesBySession.get(id)?.catch(() => undefined)
  const saved = await readSaved(e, id)
  const kept = held.get(id)

  return kept && (!saved || !isOvertaken(kept, saved)) ? { session: { savedAt: kept.savedAt, ...kept.session } } : saved
}

export async function readRemoteState(e: SaveEngine, id: string, live: Session, leases: ViewerLeases) {
  const viewers = Object.keys(leases).length > 0 ? { viewers: remoteViewerReceipts(leases) } : {}
  const log =
    (await e
      .commands?.(id)
      .read()
      .catch(() => null)) ?? EMPTY_LOG
  const savedFloor = live.remoteCommandFloor ?? 0
  if (Object.keys(log.commands).length === 0 && log.floor === 0 && !live.remoteCommands && savedFloor === 0)
    return viewers
  const saved = await readSaved(e, id)
  if (!saved?.session) {
    const floor = Math.max(log.floor, savedFloor)
    return floor > 0 ? { ...viewers, remoteHistoryAfter: floor } : viewers
  }
  const durable = upgradeSession(saved.session)
  const commands = remoteCommandState(withLegacy(log, durable), durable)
  return { receipts: remoteReceipts(commands), ...viewers, remoteHistoryAfter: commands.floor }
}

export async function readDurableSession(e: SaveEngine, id: string): Promise<Session> {
  const saved = await readSaved(e, id)
  if (!saved?.session) throw new Error('The Inbox state could not be confirmed saved.')
  return upgradeSession(saved.session)
}

export async function readSettledSession(e: SaveEngine, id: string): Promise<Session> {
  const saved = await readSettled(e, id)
  return saved?.session ? upgradeSession(saved.session) : emptySession()
}
