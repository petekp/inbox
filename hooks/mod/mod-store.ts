/**
 * What the engine's store throws when another process holds the lock on its file. Only `set` and `delete` take the
 * lock, and the engine retries it for under a second before throwing.
 */
const LOCK_HELD = 'Lock file is already being held'
/** The waits before each retry of a store write that met a held lock, about two seconds in all. */
const LOCK_RETRY_WAITS_MS = [100, 200, 300, 500, 900]
/**
 * What the engine's store throws when a `set` would take the whole store past its cap, as in "$.store.set: the store
 * would be 4197799 characters, over the 4194304 limit". Every session of the mod shares the one store.
 */
const STORE_FULL = /the store would be \d+ characters, over the \d+ limit/

export const isLockHeld = (error: unknown) => error instanceof Error && error.message.includes(LOCK_HELD)

export const isStoreFull = (error: unknown) => error instanceof Error && STORE_FULL.test(error.message)

/** The store's versioned read and write, on Claude Code 2.1.333 and later. */
export type StoreVersions = {
  /** The value under `key`, and the version it stands at: 0 while unset. */
  get: (key: string) => Promise<{ value: unknown; version: number }>
  /** Sets `key` only while it stands at `ifVersion`, and says whether it did. */
  set: (key: string, value: unknown, ifVersion: number) => Promise<{ isSet: boolean }>
}

/** The first Claude Code release whose `$.store` reads and writes versions. */
const STORE_VERSIONS_SINCE = [2, 1, 333] as const

/** Whether Claude Code at `release`, such as `2.1.337` or `2.1.337-dev`, is `since` or later. False when `release` cannot be read. */
export function isReleaseSince(release: string, since: readonly [number, number, number]): boolean {
  const parts = release.split(/[.-]/).slice(0, 3).map(Number)
  if (parts.length < 3 || parts.some(n => !Number.isInteger(n))) return false
  for (const [i, sincePart] of since.entries()) {
    const part = parts[i] ?? 0
    if (part !== sincePart) return part > sincePart
  }

  return true
}

/** Whether Claude Code at `release` reads and writes store versions. */
export const hasStoreVersions = (release: string) => isReleaseSince(release, STORE_VERSIONS_SINCE)

/** How many times a versioned change reads and changes a key again after another session wrote it first. */
export const VERSION_MISS_TRIES = 5

/** The store calls `changeKey` makes. `versions` resolves null on Claude Code before 2.1.333. */
type KeyStore = {
  store: {
    get: (key: string) => Promise<unknown>
    set: (key: string, value: unknown) => Promise<void>
    versions: () => Promise<StoreVersions | null>
  }
  sleep: (ms: number) => Promise<void>
}

/**
 * Sets `key` to what `change` makes of its value, or leaves it when `change` returns null. Returns whether it wrote.
 * With store versions, the write lands only while the key stands at the version read, and each miss reads and
 * changes the key again, so a write another session makes between the read and the write is kept. Without them,
 * that write is lost.
 */
export async function changeKey(
  e: KeyStore,
  key: string,
  change: (value: unknown) => { value: unknown } | null,
): Promise<boolean> {
  const versions = await e.store.versions()
  return whileLockHeld(e, async () => {
    if (!versions) {
      const next = change(await e.store.get(key))
      if (next) await e.store.set(key, next.value)
      return next !== null
    }
    for (let tries = 0; tries < VERSION_MISS_TRIES; tries++) {
      const held = await versions.get(key)
      const next = change(held.value)
      if (!next) return false
      if ((await versions.set(key, next.value, held.version)).isSet) return true
    }
    throw new Error(`another session changed ${key} before each of ${VERSION_MISS_TRIES} writes`)
  })
}

/** Runs `write`, and again after each wait in `LOCK_RETRY_WAITS_MS` while the store's lock is held. */
export async function whileLockHeld<T>(
  e: { sleep: (ms: number) => Promise<void> },
  write: () => Promise<T>,
): Promise<T> {
  for (const ms of LOCK_RETRY_WAITS_MS) {
    try {
      return await write()
    } catch (error) {
      if (!isLockHeld(error)) throw error
      await e.sleep(ms)
    }
  }
  return write()
}

/** How many of the store's largest keys a full store's log line names. */
const NAMED_KEYS = 3

/**
 * The store's largest keys, largest first, each with its size in characters, as "s:abc (1203456)". A key whose value
 * cannot be read is left out.
 */
export async function largestKeys(store: {
  get: (key: string) => Promise<unknown>
  keys: () => Promise<string[]>
}): Promise<string> {
  const sizes = await Promise.all(
    (await store.keys()).map(async key => {
      const value = await store.get(key).catch(() => undefined)
      return value === undefined ? [] : [{ key, size: JSON.stringify(value).length }]
    }),
  )

  return sizes
    .flat()
    .sort((a, b) => b.size - a.size)
    .slice(0, NAMED_KEYS)
    .map(k => `${k.key} (${k.size})`)
    .join(', ')
}
