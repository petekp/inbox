import type { SessionKey } from '../../core/domain/session-tree'
import { buildSessionTree } from '../../core/domain/session-tree'
import { namedIn } from '../../core/view/go-there'
import { readSessions, type ListedSessions } from './federation'
import type { NamedFrom } from './row-view'

/** Every listed session as one read found it. */
export type SessionsRead = Awaited<ReturnType<typeof readSessions>>

/** How long one read serves the pages of single sessions, which clients read every second. */
const FRESH_MS = 5_000
/** For this long after a press its session can still change, so the next reads follow closely. */
const PRESS_SETTLES_MS = 15_000
const FRESH_AFTER_PRESS_MS = 1_000
/** A read this old shows no page, since its list would change under the person a moment later. */
const TOO_OLD_MS = 60_000

let last: { startedAt: number; read: SessionsRead } | null = null
let runningSince: number | null = null
let pressedAt = 0

/** Says that a press changed a session, so a read from before it no longer counts as fresh. */
export function noteSessionPress(): void {
  pressedAt = Date.now()
}

/** Reads every session, and keeps the read for the pages of single sessions. */
export async function readEverySession(sessions: ListedSessions, startedAt: number): Promise<SessionsRead> {
  const read = await readSessions(sessions, startedAt)
  if (!last || last.startedAt < startedAt) last = { startedAt, read }
  return read
}

function startRead(listed: () => Promise<ListedSessions>): void {
  const startedAt = Date.now()
  runningSince = startedAt
  void listed()
    .then(sessions => readEverySession(sessions, startedAt))
    .catch(() => undefined)
    .finally(() => {
      if (runningSince === startedAt) runningSince = null
    })
}

/**
 * The latest read of every session, or null when the last one is missing or too old. It starts the next read when one is due and
 * never waits for it, so a computer that can't be reached holds up no page.
 */
export function latestSessions(listed: () => Promise<ListedSessions>): SessionsRead | null {
  const now = Date.now()
  const freshFor = now - pressedAt < PRESS_SETTLES_MS ? FRESH_AFTER_PRESS_MS : FRESH_MS
  const isFresh = last !== null && last.startedAt >= pressedAt && now - last.startedAt < freshFor
  const isOnItsWay = runningSince !== null && runningSince >= pressedAt
  if (!isFresh && !isOnItsWay) startRead(listed)

  return last !== null && now - last.startedAt < TOO_OLD_MS ? last.read : null
}

/** The session a client opens by `ownId`, or null when it is not in `read`. */
export function ownKeyIn({ summaries, idOfSessionKey }: SessionsRead, ownId: string): SessionKey | null {
  return summaries.find(s => idOfSessionKey(s.sessionKey) === ownId)?.sessionKey ?? null
}

/** The sessions the asks of the session a client opens by `ownId` can name, or null when it is not listed. */
export function namedFromSession(ownId: string, listed: () => Promise<ListedSessions>): NamedFrom | null {
  const read = latestSessions(listed)
  const ownKey = read && ownKeyIn(read, ownId)
  if (!read || ownKey === null) return null
  const namedBy = namedIn(buildSessionTree(read.summaries))

  return { named: item => namedBy(ownKey, item), idOf: read.idOfSessionKey }
}
