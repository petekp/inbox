import type { ClientId } from '../core/domain/client-features'
import { localStateFolder } from '../core/remote/local-provider'
import { removeSessionSummary, writeSessionSummary } from '../core/remote/session-summary'
import type { PressOutcomes } from '../core/remote/session-summary'
import type { OpenDialog } from '../core/view/dialog-row'
import type { SessionView } from '../core/view/session-view'
import type { Session } from '../types'
import { herdrLog } from './herdr-log'
import { withLock } from './lock'
import { statePath } from './session-state'
import { summaryFiles } from './summary-files'

/** A session as a Node host saves it, with when it ended. */
export type EndingSession = Session & { sessionId: string; endedAt: number | null }

/** What a Node host gives the summary writer about one of its sessions. */
export type SummaryHost<S extends EndingSession> = {
  client: ClientId
  agent: string
  remoteActions: readonly string[]
  read(sessionId: string): Promise<S>
  projectFolder(s: S): string | null
  openDialog(s: S): OpenDialog | null
  view(s: S, now: number): SessionView
}

/** The lock a session's summary writes and its removal hold. */
export const summaryLock = (dir: string, sessionId: string) => `${statePath(dir, sessionId)}.summary`

/**
 * Writes the session summary of each state written, from its newest saved state, inside Herdr or not. Hooks, updates
 * and the server run in separate processes, so each write holds the session's summary lock and reads the state inside
 * it. An ended session gets none: a write that finds it ended, before or after writing, removes its summary, in case
 * the end's removal did not run or a write landed after it. `pid` is the agent's process, when this process knows it.
 * `outcomes` holds the presses from scoped inboxes this process applied. Undefined when `env` names no state folder.
 */
export function summaryPublisher<S extends EndingSession>(
  env: NodeJS.ProcessEnv,
  dir: string,
  now: () => number,
  host: SummaryHost<S>,
  pid: Promise<number | null> | number | null,
  outcomes: PressOutcomes | null = null,
  log = herdrLog(dir),
): ((written: S) => Promise<void>) | undefined {
  const folder = localStateFolder(env)
  if (!folder) return undefined
  const files = summaryFiles(log)

  return async written => {
    const id = written.sessionId
    await withLock(summaryLock(dir, id), async () => {
      const s = await host.read(id)
      if (s.endedAt === null) {
        const at = now()
        const source = {
          client: host.client,
          sessionId: id,
          agent: host.agent,
          projectFolder: host.projectFolder(s),
          remoteActions: host.remoteActions,
          openDialog: host.openDialog(s),
          env,
        }
        await writeSessionSummary(files, folder, source, s, host.view(s, at), at, await pid, outcomes?.of(id) ?? {})
      }
      const isEnded = s.endedAt !== null || (await host.read(id)).endedAt !== null
      if (isEnded) await removeSessionSummary(files, folder, host.client, id)
    })
  }
}

/** Runs each of `writes` on every state written, or is undefined when none is given. */
export function eachOnWrite<S>(
  ...writes: (((s: S) => Promise<void>) | undefined)[]
): ((s: S) => Promise<void>) | undefined {
  const given = writes.filter((w): w is (s: S) => Promise<void> => w !== undefined)
  if (given.length === 0) return undefined

  return async s => {
    await Promise.all(given.map(w => w(s)))
  }
}

/**
 * Removes a session's summary as the session ends, after its state saved `endedAt`. When the summary lock stays busy
 * past `waitMs`, it removes the summary without the lock: the writer holding it removes the summary again once it
 * reads `endedAt`. `waitMs` fits inside the host's hook limit.
 */
export async function removeEndedSummary(
  env: NodeJS.ProcessEnv,
  dir: string,
  client: ClientId,
  sessionId: string,
  waitMs: number,
): Promise<void> {
  const folder = localStateFolder(env)
  if (!folder) return
  let isRemoved = false
  const remove = async () => {
    await removeSessionSummary(summaryFiles(herdrLog(dir)), folder, client, sessionId)
    isRemoved = true
  }
  await withLock(summaryLock(dir, sessionId), remove, waitMs).catch(() => undefined)
  if (!isRemoved) await remove()
}
