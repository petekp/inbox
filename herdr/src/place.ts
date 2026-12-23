import { publishedSessionPath } from '../../core/remote/herdr'
import { isTooLargeError, readSessionFile } from '../../core/remote/herdr-read'
import type { ReadSession } from '../../core/remote/herdr-read'
import type { HerdrCalls } from './io'
import { REMOTE_APP_HOME, REMOTE_SUM } from './machine'
import { isWindowsPath } from '../../core/domain/local-paths'
import type { QueueIo } from './press-queue'
import type { HeldRead } from './reads'

/** A session on a Windows machine, which the look cannot read from another machine. */
export type Unsupported = { is: 'unsupported' }

/**
 * What reading the session gave: its file as read, `unchanged` when a check found the file as the last read left it,
 * `unreachable` when Herdr could not reach the session's machine, with why, or `unsupported`.
 */
export type PlaceRead = ReadSession | Unsupported | { is: 'unchanged' } | { is: 'unreachable'; why: string }

/**
 * Why a session on another machine whose app home is a Windows path is not read: a read there runs `cksum`, and a
 * press is written through `sh`, which a Windows machine may not have.
 */
const WINDOWS_MACHINE: Unsupported = { is: 'unsupported' }

/** What a read waits with: `sleep` for a pause, and `timer.after` for a deadline it cancels once its answer comes. */
export type ReadClock = {
  sleep(ms: number): Promise<unknown>
  timer: { after(ms: number, fn: () => void): { cancel(): void } }
}

/**
 * Where a session's host runs and publishes: its machine (null for this computer), the press queue's files and
 * commands there, the app home it publishes under, and how to read its session file.
 */
export type Place = {
  machine: string | null
  io: QueueIo
  /** The app home. On another machine whose host does not name it, it is known after the first read. */
  appHome(): string
  /**
   * Gives `unchanged` while the file is still as the read `held` gives found it. It asks `held` once it has the file,
   * since another pane can have read the same change meanwhile.
   */
  read(sessionId: string, clock: ReadClock, held?: () => HeldRead | null): Promise<PlaceRead>
}

/** Before a read finds the app home on another machine: a relative path, which a remote write refuses. */
const UNKNOWN_HOME = 'app-home-not-read'

/** How long a command on another machine may take before the look counts the machine unreachable. */
const REMOTE_TIMEOUT_MS = 10_000

/** `cksum`'s exit code for a file it cannot read, such as one with no read permission, so the machine did answer. */
const CKSUM_READ_FAILED = 1

/** How long reading the session file there may take: longer than a command, since the file can hold up to 1 MiB. */
const READ_TIMEOUT_MS = 30_000

/**
 * Resolves as `p` does, or rejects once `ms` pass, since Herdr's `readTextFile` has no timeout of its own. Herdr
 * counts each pending timer and sleep toward a limit of 1,024 outstanding tasks, and a sleep cannot be cancelled, so the
 * deadline is a timer cancelled as soon as `p` settles.
 */
function within<T>(p: Promise<T>, ms: number, clock: ReadClock): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const deadline = clock.timer.after(ms, () => reject(new Error(`no answer within ${ms / 1000} s`)))
    p.then(
      value => {
        deadline.cancel()
        resolve(value)
      },
      (e: unknown) => {
        deadline.cancel()
        reject(e)
      },
    )
  })
}

/**
 * The place of a session: this computer's uses `local` and Herdr's own app home. Another machine's uses the app home
 * its host names in `labelledHome`, else asks that machine at its first read and keeps the answer for the machine.
 */
export function placesOn(calls: HerdrCalls, local: QueueIo, ioOn: (machine: string) => QueueIo) {
  /** The file each read came from: its text on this computer, its checksum on another machine. */
  const fileOf = new WeakMap<HeldRead, string>()
  const heldFileOf = (held: HeldRead | null) => (held === null ? undefined : fileOf.get(held))

  const here: Place = {
    machine: null,
    io: local,
    appHome: calls.appHome,
    async read(sessionId, clock, held = () => null) {
      let heldText: string | undefined
      let text = null as string | null
      const readChanged = async (path: string) => {
        text = null
        text = await calls.readTextFile(path)
        heldText = heldFileOf(held())
        return text === heldText ? null : text
      }
      const path = publishedSessionPath(calls.appHome(), sessionId)
      const read = await readSessionFile(readChanged, path, ms => clock.sleep(ms))
      if (text !== null && text === heldText) return { is: 'unchanged' }
      if (text !== null) fileOf.set(read, text)
      return read
    },
  }
  const asked = new Map<string, string>()

  function remote(machine: string, labelledHome: string | null): Place {
    const run = (argv: readonly string[], clock: ReadClock) => {
      const [command = '', ...args] = argv
      return within(calls.exec(command, args, { on: machine, timeout: REMOTE_TIMEOUT_MS }), REMOTE_TIMEOUT_MS, clock)
    }

    async function homeOf(clock: ReadClock): Promise<string | PlaceRead> {
      const known = labelledHome ?? asked.get(machine)
      if (known !== undefined) return known
      const r = await run(REMOTE_APP_HOME, clock).catch((e: unknown) => String(e))
      if (typeof r === 'string') return { is: 'unreachable', why: r }
      const found = r.stdout.trim()
      if (r.code !== 0 || !found.startsWith('/')) return { is: 'read-failed', reason: `no app home on ${machine}` }
      asked.set(machine, found)
      return found
    }

    return {
      machine,
      io: ioOn(machine),
      appHome: () => labelledHome ?? asked.get(machine) ?? UNKNOWN_HOME,
      async read(sessionId, clock, held = () => null) {
        if (labelledHome !== null && isWindowsPath(labelledHome)) return WINDOWS_MACHINE
        const home = await homeOf(clock)
        if (typeof home !== 'string') return home
        const path = publishedSessionPath(home, sessionId)
        const summed = await run([...REMOTE_SUM, path], clock).catch((e: unknown) => String(e))
        if (typeof summed === 'string') return { is: 'unreachable', why: summed }
        const sum = summed.code === 0 ? summed.stdout.split(' ').slice(0, 2).join(' ') : ''
        if (sum !== '' && sum === heldFileOf(held())) return { is: 'unchanged' }
        let failure: string | null = null
        const readText = (p: string) =>
          within(calls.readTextFile(p, { on: machine }), READ_TIMEOUT_MS, clock).catch((e: unknown) => {
            if (!isTooLargeError(e)) failure = String(e)
            throw e
          })
        const read = await readSessionFile(readText, path, ms => clock.sleep(ms))
        const isUnreadableThere = summed.code === CKSUM_READ_FAILED
        if (failure !== null && !isUnreadableThere) return { is: 'unreachable', why: failure }
        const isKnownBySum = sum !== '' && read.is !== 'torn' && read.is !== 'missing'
        if (isKnownBySum) fileOf.set(read, sum)
        return read
      },
    }
  }

  return (machine: string | null, labelledHome: string | null = null): Place =>
    machine === null ? here : remote(machine, labelledHome)
}
