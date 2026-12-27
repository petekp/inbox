import { KEPT_SESSIONS } from '../../core/domain/ledger'
import { mapFiles } from '../../core/runtime/file-batches'
import type { SaveEngine } from './mod-saves'
import type { SavedRecord } from './mod-sessions'
import { isStoreFull, largestKeys, whileLockHeld } from './mod-store'
import { draftKey } from './mod-reply-drafts'
import { dropUnreadSharedViews } from './mod-pr-shared'

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

async function deleteSaves(e: SaveEngine, keys: string[]) {
  const errors = await mapFiles(keys, async key => {
    try {
      await whileLockHeld(e, () => e.store.delete(key))
    } catch (error) {
      return { error }
    }
    if (key.startsWith('s:')) {
      const id = key.slice('s:'.length)
      await whileLockHeld(e, () => e.store.delete(draftKey(id))).catch(() =>
        e.log('inbox: could not remove reply drafts'),
      )
      await e
        .commands?.(id)
        .remove()
        .catch((error: unknown) =>
          e.log(`inbox: deleting the command log of session ${id} failed: ${errorText(error)}`),
        )
    }
    return null
  })
  const failed = errors.find(result => result !== null)
  if (failed) throw failed.error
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

async function endedSaves(e: SaveEngine, keys: string[], keep: string, running: ReadonlySet<string>) {
  const ended = keys.filter(k => k.startsWith('s:') && k !== keep && !running.has(k.slice('s:'.length)))
  const ages = await mapFiles(ended, k => savedAge(e, k))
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
  let freed = 0
  for (const next of saves) {
    if (freed >= size) break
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
export async function pruneSaves(e: SaveEngine, keep: string): Promise<boolean> {
  const keys = await e.store.keys()
  // `p:` keys held the last-session offer, which earlier builds saved per folder.
  const legacy = keys.filter(key => key.startsWith('p:'))
  const otherSessions = keys.filter(key => key.startsWith('s:') && key !== keep)
  if (otherSessions.length <= KEPT_SESSIONS) {
    await deleteSaves(e, legacy)
    return true
  }

  const running = await e.runningSessions()
  if (!running) {
    e.log('inbox: skipped session cleanup because the running conversations could not be identified')
    await deleteSaves(e, legacy)
    return false
  }
  const { count, saves } = await endedSaves(e, keys, keep, running)
  const stale = saves.slice(0, Math.max(0, count - KEPT_SESSIONS)).map(age => age.key)
  await deleteSaves(e, [...stale, ...legacy])
  return true
}

/**
 * Sets `key` through `set`. When the store refuses the set as full, drops the shared PR views no fetch reads and
 * tries again. When it is still full, deletes the saved sessions of the conversations that have ended, oldest first,
 * until they free the value's size, and tries once more. A running conversation's saved session is never deleted. When
 * the set still fails as full, its error names the store's largest keys.
 */
export async function setMakingRoom(e: SaveEngine, key: string, value: unknown, set: () => Promise<void>) {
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
