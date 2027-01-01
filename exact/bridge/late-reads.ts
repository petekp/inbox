/** The longest a read of every session waits for a computer that it has read before. */
const ANSWER_WAIT_MS = 1_000
/** A read older than this stands in for no newer one, as when nothing was read for a while. */
const TOO_OLD_MS = 60_000

type Source<T> = { last: { at: number; get: () => T } | null; running: Promise<void> | null }

/**
 * Reads of sources on other computers, so one that is slow to answer holds up no other. While a source's read runs on past
 * `ANSWER_WAIT_MS`, its last one stands in, be it a value or an error, and a later call gets what the late read found.
 */
export function lateReads<T>() {
  const sources = new Map<string, Source<T>>()

  return {
    async read(id: string, start: () => Promise<T>): Promise<T> {
      const source = sources.get(id) ?? { last: null, running: null }
      sources.set(id, source)
      source.running ??= start()
        .then(
          value => {
            source.last = { at: Date.now(), get: () => value }
          },
          (error: unknown) => {
            source.last = {
              at: Date.now(),
              get: () => {
                throw error
              },
            }
          },
        )
        .finally(() => {
          source.running = null
        })
      const canStandIn = source.last !== null && Date.now() - source.last.at < TOO_OLD_MS
      await (canStandIn ? Promise.race([source.running, Bun.sleep(ANSWER_WAIT_MS)]) : source.running)
      if (source.last === null) throw new Error(`The read of ${id} ended with no result.`)

      return source.last.get()
    },
    /** Forgets a source that a press has changed, so the next call waits for a read that starts after it. */
    forget(id: string): void {
      sources.delete(id)
    },
    /** Forgets every source but those `ids` names, so none comes back with what it held before it was away. */
    keepOnly(ids: ReadonlySet<string>): void {
      for (const id of sources.keys()) if (!ids.has(id)) sources.delete(id)
    },
  }
}
