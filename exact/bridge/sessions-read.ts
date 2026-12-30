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
/** The oldest read a page draws while the next one runs. */
const SHOWN_MS = 60_000
/** The longest a page waits for the other sessions, so a computer that can't be reached holds up no page. */
const WAIT_MS = 1_500

type Running = { startedAt: number; done: Promise<SessionsRead | null> }

let last: { startedAt: number; read: SessionsRead } | null = null
let running: Running | null = null
let pressedAt = 0

/** Says that a press changed another session, so a read from before it no longer counts as fresh. */
export function noteSessionPress(): void {
  pressedAt = Date.now()
}

function startRead(listed: () => Promise<ListedSessions>): Running {
  const startedAt = Date.now()
  const done = listed()
    .then(sessions => readSessions(sessions, startedAt))
    .then(
      read => {
        if (!last || last.startedAt < startedAt) last = { startedAt, read }
        return read
      },
      () => null,
    )
  const started = { startedAt, done }
  running = started
  void done.then(() => {
    if (running === started) running = null
  })

  return started
}

/** The latest read of every session, or null while none that a page can draw has ended. */
export async function sharedSessions(listed: () => Promise<ListedSessions>): Promise<SessionsRead | null> {
  const now = Date.now()
  const freshFor = now - pressedAt < PRESS_SETTLES_MS ? FRESH_AFTER_PRESS_MS : FRESH_MS
  const shown = last && now - last.startedAt < SHOWN_MS ? last : null
  const knowsPress = shown !== null && shown.startedAt >= pressedAt
  if (shown && knowsPress && now - shown.startedAt < freshFor) return shown.read
  const next = running && running.startedAt >= pressedAt ? running : startRead(listed)
  if (shown && knowsPress) return shown.read

  let timer: ReturnType<typeof setTimeout> | undefined
  const waited = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), WAIT_MS)
  })
  const read = await Promise.race([next.done, waited])
  clearTimeout(timer)

  return read ?? shown?.read ?? null
}

/** The session a client opens by `ownId`, or null when it is not in `read`. */
export function ownKeyIn({ summaries, idOfSessionKey }: SessionsRead, ownId: string): SessionKey | null {
  return summaries.find(s => idOfSessionKey(s.sessionKey) === ownId)?.sessionKey ?? null
}

/** The sessions the asks of the session a client opens by `ownId` can name, or null when it is not listed. */
export async function namedFromSession(
  ownId: string,
  listed: () => Promise<ListedSessions>,
): Promise<NamedFrom | null> {
  const read = await sharedSessions(listed)
  const ownKey = read && ownKeyIn(read, ownId)
  if (!read || ownKey === null) return null
  const namedBy = namedIn(buildSessionTree(read.summaries))

  return { named: item => namedBy(ownKey, item), idOf: read.idOfSessionKey }
}
