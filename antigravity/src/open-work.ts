import type { StartedFile } from '../../core/remote/herdr-app'

type After = (ms: number, fn: () => void) => () => void

/**
 * Counts what the server began and has not finished, beside the work it tracks: calls it answers, timers it waits on,
 * and presses whose message waits for the agent's turn. A newer build takes over only once nothing is open, since only
 * this server's memory holds it.
 */
export function openWork(after: After) {
  let count = 0
  const open = () => {
    let isOpen = true
    count += 1
    return () => {
      if (isOpen) count -= 1
      isOpen = false
    }
  }

  return {
    isIdle: () => count === 0,
    during<T>(run: () => Promise<T>): Promise<T> {
      return run().finally(open())
    },
    after(ms: number, fn: () => void): () => void {
      const close = open()
      const cancel = after(ms, () => {
        fn()
        close()
      })

      return () => {
        cancel()
        close()
      }
    },
    /** Applies a press file, which stays open until its `waiting` part ends too. */
    async press(apply: () => Promise<StartedFile | null>): Promise<StartedFile | null> {
      const close = open()
      try {
        const started = await apply()
        const waiting = started?.waiting
        if (!waiting) {
          close()
          return started
        }
        return { ...started, waiting: () => waiting().finally(close) }
      } catch (err) {
        close()
        throw err
      }
    },
  }
}

export type OpenWork = ReturnType<typeof openWork>
