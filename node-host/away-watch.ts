import { isAwayCallDue } from '../core/runtime/away-calls'
import type { SessionHost } from '../core/runtime/session-host'
import type { Session } from '../types'
import { AWAY_CALL } from './detached-update'
import { readViewers } from './viewer-files'

/** How often a server looks whether time alone made a call due. */
export const AWAY_CHECK_MS = 60_000

/** How long a started process has to claim its call before another one starts. */
const CLAIM_WAIT_MS = 15_000

type AwayWatchDeps<S extends Session> = {
  dir: string
  now: () => number
  storeOf: (sessionId: string) => Pick<SessionHost<S>, 'now' | 'read'>
  /** Starts the session's update process in the mode that only claims the call and writes the sentences. */
  start: (sessionId: string, mode: typeof AWAY_CALL) => void
  /** What else `checkAll` runs for each session. */
  alsoCheck?: (sessionId: string) => Promise<void>
}

/** The viewers of a session as its files hold them, for a process that only reads them. */
export const savedViewers = (dir: string, sessionId: string) => ({
  read: async () => (await readViewers(dir, sessionId)).leases,
})

/** Starts the call that tells the person what changed while they were away, for the sessions one server serves. */
export function awayWatch<S extends Session>({ dir, now, storeOf, start, alsoCheck }: AwayWatchDeps<S>) {
  const watched = new Set<string>()
  const startedAt = new Map<string, number>()
  const isStarting = (id: string) => now() - (startedAt.get(id) ?? -Infinity) < CLAIM_WAIT_MS

  async function check(id: string): Promise<void> {
    watched.add(id)
    if (isStarting(id)) return
    const isDue = await isAwayCallDue({ ...storeOf(id), viewers: savedViewers(dir, id) })
    if (!isDue || isStarting(id)) return
    startedAt.set(id, now())
    start(id, AWAY_CALL)
  }

  return {
    /** Checks session `id` from now on. */
    watch: (id: string) => void watched.add(id),
    forget: (id: string) => void watched.delete(id),
    check,
    checkAll: async () => void (await Promise.allSettled([...watched].flatMap(id => [check(id), alsoCheck?.(id)]))),
  }
}
