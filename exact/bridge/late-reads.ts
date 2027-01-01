/** The longest a read of every session waits for a computer that it has read before. */
const ANSWER_WAIT_MS = 1_000

type Source<T> = { last: (() => T) | null; running: Promise<void> | null }

/**
 * Reads of sources on other computers, so one that is slow to answer holds up no other. While a source's read runs on past
 * `ANSWER_WAIT_MS`, its last one stands in, be it a value or an error, and the next call gets what the late read found.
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
            source.last = () => value
          },
          (error: unknown) => {
            source.last = () => {
              throw error
            }
          },
        )
        .finally(() => {
          source.running = null
        })
      await (source.last === null ? source.running : Promise.race([source.running, Bun.sleep(ANSWER_WAIT_MS)]))
      if (source.last === null) throw new Error(`The read of ${id} ended with no result.`)

      return source.last()
    },
    /** Forgets every source but those `ids` names, so none comes back with what it held before it was away. */
    keepOnly(ids: ReadonlySet<string>): void {
      for (const id of sources.keys()) if (!ids.has(id)) sources.delete(id)
    },
  }
}
