import { KEPT_SESSIONS } from '../../core/domain/ledger'
import type { SaveEngine } from './mod-saves'
import type { SavedRecord } from './mod-sessions'
import { whileLockHeld } from './mod-store'

export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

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
export async function dropEndedSaves(e: SaveEngine, keep: string, size: number): Promise<boolean> {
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
export async function pruneSaves(e: SaveEngine, keep: string) {
  const keys = await e.store.keys()
  // `p:` keys held the last-session offer, which earlier builds saved per folder.
  const legacy = keys.filter(key => key.startsWith('p:'))
  const otherSessions = keys.filter(key => key.startsWith('s:') && key !== keep)
  if (otherSessions.length <= KEPT_SESSIONS) return deleteSaves(e, legacy)

  const running = await e.runningSessions()
  if (!running) e.log('inbox: which sessions run could not be told, so the prune counts every other one as ended')
  const { count, saves } = await endedSaves(e, keys, keep, running)
  const stale = saves.slice(0, Math.max(0, count - KEPT_SESSIONS)).map(age => age.key)
  await deleteSaves(e, [...stale, ...legacy])
}
