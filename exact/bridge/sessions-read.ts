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
/** The longest a page waits for a read, so a computer that can't be reached holds it up no longer. */
const READ_WAIT_MS = 300
/** A read this old shows no page, since its list would change under the person a moment later. */
const TOO_OLD_MS = 60_000

let last: { startedAt: number; read: SessionsRead } | null = null
let running: { since: number; end: Promise<void> } | null = null
let pressedAt = 0

/** Says that a press changed a session, so a read from before it no longer counts as fresh. */
export function noteSessionPress(): void {
  pressedAt = Date.now()
}

/** The last read at `now`, or null for none. A clock set back leaves one dated later, which would never grow old. */
const lastReadAt = (now: number) => (last && last.startedAt <= now ? last : null)

/** Reads every session, and keeps the read for the pages of single sessions. */
export async function readEverySession(sessions: ListedSessions, startedAt: number): Promise<SessionsRead> {
  const read = await readSessions(sessions, startedAt)
  const kept = lastReadAt(Date.now())
  if (!kept || kept.startedAt < startedAt) last = { startedAt, read }
  return read
}

function startRead(listed: () => Promise<ListedSessions>): Promise<void> {
  const since = Date.now()
  const end = listed()
    .then(sessions => readEverySession(sessions, since))
    .catch(() => undefined)
    .then(() => {
      if (running?.end === end) running = null
    })
  running = { since, end }

  return end
}

const waitAMoment = (read: Promise<void>): Promise<void> => Promise.race([read, Bun.sleep(READ_WAIT_MS)])

/** When the last press changed a session, or 0. A press dated later than `now` was noted before the clock was set back. */
const lastPressAt = (now: number): number => (pressedAt <= now ? pressedAt : 0)

/** Waits a moment for the next read while a press can still change its session, so the page shows what the press did. */
export async function readAfterPress(listed: () => Promise<ListedSessions>): Promise<void> {
  const now = Date.now()
  if (now - lastPressAt(now) >= PRESS_SETTLES_MS) return
  await waitAMoment(running?.end ?? startRead(listed))
}

/**
 * The latest read of every session, or null when the last one is missing or too old. It starts the next read when one is due and
 * never waits for it, so a computer that can't be reached holds up no page.
 */
export function latestSessions(listed: () => Promise<ListedSessions>): SessionsRead | null {
  const now = Date.now()
  const kept = lastReadAt(now)
  const pressed = lastPressAt(now)
  const freshFor = now - pressed < PRESS_SETTLES_MS ? FRESH_AFTER_PRESS_MS : FRESH_MS
  const isFresh = kept !== null && kept.startedAt >= pressed && now - kept.startedAt < freshFor
  const isOnItsWay = running !== null && running.since >= pressed
  if (!isFresh && !isOnItsWay) void startRead(listed)

  return kept !== null && now - kept.startedAt < TOO_OLD_MS ? kept.read : null
}

/** The session a client opens by `ownId`, or null when it is not in `read`. */
export function ownKeyIn({ summaries, idOfSessionKey }: SessionsRead, ownId: string): SessionKey | null {
  return summaries.find(s => idOfSessionKey(s.sessionKey) === ownId)?.sessionKey ?? null
}

/**
 * The sessions the asks of the session a client opens by `ownId` can name, or null when it is not listed. With no read to
 * show, it waits a moment for one, so the row's first button does not change just after the page opens.
 */
export async function namedFromSession(
  ownId: string,
  listed: () => Promise<ListedSessions>,
): Promise<NamedFrom | null> {
  if (latestSessions(listed) === null && running) await waitAMoment(running.end)
  const read = latestSessions(listed)
  const ownKey = read && ownKeyIn(read, ownId)
  if (!read || ownKey === null) return null
  const namedBy = namedIn(buildSessionTree(read.summaries))

  return { named: item => namedBy(ownKey, item), idOf: read.idOfSessionKey }
}
