import { readHcGet, readStatusEvent } from './terminal-status'
import type { TerminalStatus } from './terminal-status'

/** One running `hc events --json`: its output lines, which end when it exits, and how to stop it. */
export type EventStream = { lines: AsyncIterable<string>; stop(): void }

/** What `hc get <terminal> --json` read: the terminal's status and its foreground program's pid. */
export type TerminalReading = ReturnType<typeof readHcGet>

/** How long the server waits to follow `hc events` again after every `hc` it tried has ended. */
const REFOLLOW_MS = 5_000

type TerminalFollow = {
  spawn: (args: string[]) => EventStream
  /** The `hc` binaries to try, in order. */
  hcs: readonly string[]
  terminal: string
  /** Called with the `hc` that followed, at its first line, before any status it reports. */
  started: (hc: string) => Promise<void>
  /** Called with each status of `terminal`, one at a time, in the order `hc events` printed them. */
  status: (status: TerminalStatus) => Promise<void>
  after: (ms: number, fn: () => void) => () => void
  log: (text: string) => void
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Follows the terminal's status with `hc events --json`. An `hc` that does not start, or ends before it prints, gives
 * way to the next. Once every `hc` has ended, it follows again after `REFOLLOW_MS`. Returns how to stop.
 */
export function followTerminal(f: TerminalFollow): () => void {
  let isStopped = false
  let stream: EventStream | null = null
  let cancelRefollow: (() => void) | null = null

  const followWith = async (hc: string): Promise<boolean> => {
    let hasPrinted = false
    let current: EventStream | null = null
    try {
      current = f.spawn([hc, 'events', '--json'])
      stream = current
      for await (const line of current.lines) {
        if (isStopped) break
        if (!hasPrinted) {
          hasPrinted = true
          await f.started(hc)
        }
        const status = readStatusEvent(line, f.terminal)
        if (status) await f.status(status)
      }
    } catch (err) {
      f.log(`agy terminal status: ${hc} events failed: ${message(err)}`)
    } finally {
      current?.stop()
    }

    return hasPrinted
  }
  const follow = async () => {
    for (const hc of f.hcs) if (isStopped || (await followWith(hc))) break
    if (!isStopped) cancelRefollow = f.after(REFOLLOW_MS, () => void follow())
  }
  void follow()

  return () => {
    isStopped = true
    stream?.stop()
    cancelRefollow?.()
  }
}
