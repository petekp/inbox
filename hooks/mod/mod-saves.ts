import { EMPTY_LOG, remoteCommandState, remoteReceipts, withLegacy } from '../../core/runtime/remote-command-state'
import type { RecordAnswers } from '../../core/runtime/history-store'
import { withHistory, type HistoryEngine } from './mod-history'
import type { ModCommandStore } from './mod-command-log'
import { followCommandRows, movedLegacyCommands } from '../../core/runtime/command-store'
import { remoteViewerReceipts } from '../../core/runtime/remote-viewers'
import type { Session, ViewerLeases } from '../../types'
import { dropEndedSaves, errorText, pruneSaves } from './mod-save-prune'
import { dropUnreadSharedViews } from './mod-pr-shared'
import { type Changed, type ModSession, type Owner, type SavedRecord, sessionKey } from './mod-sessions'
import { sessionState, viewerLeases } from './mod-state'
import { isLockHeld, isStoreFull, largestKeys, type StoreVersions, whileLockHeld } from './mod-store'
import { emptySession, upgradeSession } from '../../core/view/session-files'
import { pruned } from '../../core/runtime/session-presses'
import { SESSION_VERSION } from '../../core/domain/session-version'

const savesBySession = new Map<string, Promise<void>>()
const drawing = new Map<string, Set<Promise<unknown>>>()

/** The engine can show an atom write before its promise resolves. A resume must wait for its save too. */
export async function pendingDrawnSave<T>(id: string, writing: Promise<T>): Promise<T> {
  const pending = drawing.get(id) ?? new Set<Promise<unknown>>()
  drawing.set(id, pending)
  pending.add(writing)
  try {
    return await writing
  } finally {
    pending.delete(writing)
    if (pending.size === 0) drawing.delete(id)
  }
}

type SaveResult = 'full' | 'locked' | null
type DrawnSaves = { revision: number; latest: Promise<SaveResult>; isPruned: boolean; record?: RecordAnswers }
const drawnSaves = new WeakMap<Owner, DrawnSaves>()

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
type Unwritten = { session: Session; savedAt: number; record?: RecordAnswers }
/** A conversation's session that met a held lock through every retry, as its last change left it. */
type Held = Unwritten & { since: number; timer: Timer }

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

/**
 * Changes a conversation's saved session, after its pending saves, and prunes it with `pruned`. A session the store
 * cannot read stays as it is. A write that meets a held lock through every retry holds the changed session, and the
 * result is what it will write.
 */
export function changeSaved(e: SaveEngine, id: string, change: Change, history?: HistoryEngine): Promise<Changed> {
  const pending = drawing.get(id)
  if (pending) return Promise.allSettled(pending).then(() => changeSaved(e, id, change, history))
  sessionState.savedWrites++
  // The read, the change and the write run in the save queue, so two changes to one saved session cannot both
  // start from the same read.
  // A retry reads again, so it cannot write over a save another process made meanwhile.
  // While a session is held the lock was last seen held, so a write tries once and the timer tries again.
  const changed = sessionState.saving.then(async (): Promise<Changed> => {
    const nothing = (): Changed => ({
      before: emptySession(),
      after: emptySession(),
      isDrawn: false,
      unsaved: null,
    })
    let result = nothing()
    let unwritten: Unwritten | null = null
    const tries = held.has(id)
      ? <T>(write: () => Promise<T>) => write()
      : <T>(write: () => Promise<T>) => whileLockHeld(e, write)
    try {
      await tries(async () => {
        result = nothing()
        unwritten = null
        const read = await sessionToChange(e, id)
        if (!read) {
          result.unsaved = 'unreadable'
          return
        }
        const { session: after, record } = await withHistory(history, id, read.session, await change(read.session))
        const leases = viewerLeases.peek(id)
        result = {
          before: read.session,
          after: after === read.session ? after : forSaving(after, await e.now(), leases),
          isDrawn: false,
          unsaved: null,
        }
        if (result.after === read.session) return
        unwritten = { session: result.after, savedAt: read.savedAt, record: record ?? held.get(id)?.record }
        await writeSaved(e, id, read.savedAt, result.after)
        await unwritten.record?.(after)
        dropHeldNow(id)
      })
    } catch (error) {
      if (!isLockHeld(error)) throw error
      const toHold = unwritten as Unwritten | null
      if (toHold) {
        await hold(e, id, toHold, error)
        result = { ...result, unsaved: 'locked' }
      }
    }

    return result
  })
  const write = changed.then(() => undefined)
  sessionState.saving = write.catch(() => undefined)
  track(id, write)

  return changed
}

/** Holds `id`'s changed session, and starts the background tries when nothing was held. */
async function hold(e: SaveEngine, id: string, changed: Unwritten, error: unknown) {
  const kept = held.get(id)
  if (kept) {
    kept.session = changed.session
    kept.record = changed.record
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
      await entry.record?.(entry.session)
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
  const write = tried.catch((error: unknown) => {
    if (held.get(id) !== entry) return
    dropHeldNow(id)
    logSaveFailure(e, id, error)
  })
  sessionState.saving = write
  track(id, write)
}

function logSaveFailure(e: SaveEngine, id: string, error: unknown) {
  e.log(`inbox: saving session ${id} failed: ${errorText(error)}`)
}

/**
 * Saves a conversation's session, once every earlier save has landed. The first save of each conversation also prunes
 * the saved sessions of ended conversations, with `pruneSaves`. A save the store refuses as full, even once
 * `setMakingRoom` has made what room it can, or one that meets a held lock through every retry, is logged and resolves
 * `full` or `locked`, so the drawn session goes on and its next save writes it whole. A save older than one already
 * resolved is skipped, and resolves as the newest save of the conversation does, since that save writes its change.
 */
export function save(e: SaveEngine, owner: Owner, s: ModSession, record?: RecordAnswers): Promise<SaveResult> {
  const saves: DrawnSaves = drawnSaves.get(owner) ?? { revision: -1, latest: Promise.resolve(null), isPruned: false }
  if (s.revision <= saves.revision) {
    const latest = saves.latest
    if (!record || saves.record) return latest
    saves.record = record
    // The engine may have acknowledged a newer atom first. Only its durable answers can be published.
    const publish = sessionState.saving
      .then(async () => {
        if (saves.latest !== latest || saves.record !== record || (await latest)) return
        const saved = await readSaved(e, owner.id)
        if (!saved?.session) return
        await record(upgradeSession(saved.session))
        if (saves.record === record) saves.record = undefined
      })
      .catch(() => undefined)
    sessionState.saving = publish
    track(owner.id, publish)
    return publish.then(() => latest)
  }
  if (record) saves.record = record
  saves.revision = s.revision
  const { revision, ...session } = s
  const write = sessionState.saving.then(async () => {
    if (revision < saves.revision) return SKIPPED
    const publish = saves.record ?? held.get(owner.id)?.record
    try {
      await storeSession(e, owner.id, await e.now(), session, write => whileLockHeld(e, write))
    } catch (error) {
      if (!isStoreFull(error) && !isLockHeld(error)) throw error
      logSaveFailure(e, owner.id, error)
      return isStoreFull(error) ? ('full' as const) : ('locked' as const)
    }
    if (publish) {
      await publish(session)
      if (saves.record === publish) saves.record = undefined
    }
    dropHeldNow(owner.id)
    if (!saves.isPruned) {
      try {
        await pruneSaves(e, sessionKey(owner.id))
        saves.isPruned = true
      } catch (error) {
        e.log(`inbox: session cleanup failed: ${errorText(error)}`)
      }
    }
    return null
  })
  const settled = write.then(() => undefined)
  sessionState.saving = settled.catch(() => undefined)
  track(owner.id, settled)
  // A skipped save waits outside the queue, which the newer save waits on.
  saves.latest = write.then(result => (result === SKIPPED ? saves.latest : result))
  drawnSaves.set(owner, saves)

  return saves.latest
}

const SKIPPED = Symbol('skipped')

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
  const pending = drawing.get(id)
  if (pending) await Promise.allSettled(pending)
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
