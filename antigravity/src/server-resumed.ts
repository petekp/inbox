import { stat } from 'node:fs/promises'

import type { HerdrTerminal } from '../../node-host/herdr-terminal'
import { withLock } from '../../node-host/lock'
import { statePath } from '../../node-host/session-state'
import type { AgySessions, HostDeps } from './server-host'
import { applyTurnEvent } from './session'
import type { AgyState } from './state'

const LOOK_MS = 1_000
const LOOK_MAX_MS = 30_000

type ResumedDeps = Pick<HostDeps, 'dir' | 'now' | 'after' | 'conversations' | 'log'> & {
  herdrTerminal?: HerdrTerminal
  removeSummary?: (sessionId: string) => Promise<void>
}

export const leftEvent = (session: string) => ({ kind: 'left' as const, session, next: '' })

/** Keeps whether the inbox panel opened, so a restart of Herdr opens no panel on its own. */
const started = ({ herdrReport: _, ...s }: AgyState): AgyState => ({ ...s, endedAt: null })

/**
 * The saved session of a conversation agy opened again, as Herdr opens each one after a restart. agy runs no hook until
 * the next message, so nothing else would publish the session until then. This finds the conversation by the lock agy
 * holds, claims the terminal for it and publishes it. It looks until a hook names the terminal's session.
 */
export function resumedSession(
  deps: ResumedDeps,
  sessions: AgySessions,
  trackerPath: string,
  hookSession: () => Promise<string | null>,
  isServed: (id: string) => boolean,
) {
  const { dir, now } = deps
  let resumed: string | null = null
  let resumedAt = 0
  let isStopped = false
  let cancelLook: (() => void) | null = null

  async function openSaved(): Promise<string | null> {
    const [id, ...others] = (await deps.conversations?.()) ?? []
    if (id === undefined || others.length > 0) return null
    const isSaved = await stat(statePath(dir, id)).then(
      () => true,
      () => false,
    )

    return isSaved ? id : null
  }

  const end = (id: string) =>
    sessions.ended(id, s => applyTurnEvent(s, leftEvent(id), { now: now(), isOpen: false, reply: '' }).state)

  /** Resolves with whether the terminal's session is known, by a hook or by the conversation agy holds open. */
  async function look(): Promise<boolean> {
    const id = await openSaved()
    // A hook names the session under this lock too, so neither claims the terminal over the other.
    return withLock(`${trackerPath}.lock`, async () => {
      if ((await hookSession()) !== null) return true
      if (isStopped || id === null) return false
      if (!isServed(id)) {
        await end(id)
        await deps.herdrTerminal?.start(id)
        await sessions.storeOf(id, 'existing').update(started)
      }
      resumed = id
      resumedAt = now()
      return true
    })
  }

  async function follow(waitMs = LOOK_MS): Promise<void> {
    const isKnown = await look().catch((err: unknown) => {
      deps.log(`agy resumed conversation not read: ${err instanceof Error ? err.message : String(err)}`)
      return false
    })
    if (isKnown || isStopped) return
    cancelLook = deps.after(waitMs, () => void follow(Math.min(waitMs * 2, LOOK_MAX_MS)))
  }

  return {
    follow: () => (deps.conversations ? follow() : Promise.resolve()),
    /**
     * The terminal's session: the one a hook named, else the resumed one. Ends the resumed one once a hook names
     * another. One that another terminal opened since belongs to that terminal, so this one only lets go of it.
     */
    current: async (): Promise<string | null> => {
      const named = await hookSession()
      const hasMoved =
        resumed !== null &&
        resumed !== named &&
        (await deps.herdrTerminal?.isHeldElsewhere(resumed, resumedAt)) === true
      if (hasMoved) resumed = null
      if (named === null) return resumed
      const replaced = resumed
      resumed = null
      if (replaced !== null && replaced !== named) {
        await end(replaced)
        await deps.removeSummary?.(replaced)
      }

      return named
    },
    stop: () => {
      isStopped = true
      cancelLook?.()
    },
  }
}

export type ResumedSession = ReturnType<typeof resumedSession>
