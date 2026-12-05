import { publishedSessionPath } from '../../core/remote/herdr'
import { readSessionFile } from '../../core/remote/herdr-read'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { HerdrCalls } from './io'
import { REMOTE_APP_HOME } from './machine'
import type { QueueIo } from './press-queue'

/**
 * Where a session's host runs and publishes: its machine (null for this computer), the press queue's files and
 * commands there, the app home it publishes under, and how to read its session file.
 */
type Place = {
  machine: string | null
  io: QueueIo
  /** The app home. On another machine it is known after the first read, and before that names no folder. */
  appHome(): string
  read(sessionId: string, sleep: (ms: number) => Promise<unknown>): Promise<ReadSession>
}

/** Before a read finds the app home on another machine: a relative path, which a remote write refuses. */
const UNKNOWN_HOME = 'app-home-not-read'

/**
 * The place of each machine, made once: this computer's uses `local` and Herdr's own app home, and another machine's
 * asks that machine for its app home at its first read, and again after a failed ask.
 */
export function placesOn(calls: HerdrCalls, local: QueueIo, ioOn: (machine: string) => QueueIo) {
  const here: Place = {
    machine: null,
    io: local,
    appHome: calls.appHome,
    read: (sessionId, sleep) =>
      readSessionFile(calls.readTextFile, publishedSessionPath(calls.appHome(), sessionId), sleep),
  }
  const made = new Map<string, Place>()

  function remote(machine: string): Place {
    let home: string | null = null
    async function askHome(): Promise<string> {
      const [command = 'sh', ...args] = REMOTE_APP_HOME
      const r = await calls.exec(command, args, { on: machine, timeout: 10_000 })
      const found = r.stdout.trim()
      if (r.code !== 0 || !found.startsWith('/')) throw new Error(`no app home on ${machine}: ${r.stderr.trim()}`)
      return found
    }

    return {
      machine,
      io: ioOn(machine),
      appHome: () => home ?? UNKNOWN_HOME,
      async read(sessionId, sleep) {
        const asked = home ?? (await askHome().catch((e: unknown) => e))
        if (typeof asked !== 'string') return { is: 'refused', reason: String(asked) }
        home = asked
        const path = publishedSessionPath(asked, sessionId)
        return readSessionFile(p => calls.readTextFile(p, { on: machine }), path, sleep)
      },
    }
  }

  return (machine: string | null): Place => {
    if (machine === null) return here
    const place = made.get(machine) ?? remote(machine)
    made.set(machine, place)
    return place
  }
}
