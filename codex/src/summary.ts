import { localStateFolder } from '../../core/remote/local-provider'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { removeSessionSummary, sweepLocalState, writeSessionSummary } from '../../core/remote/session-summary'
import type { PressOutcomes } from '../../core/remote/session-summary'
import { herdrLog } from '../../node-host/herdr-log'
import { summaryFiles } from '../../node-host/summary-files'
import { viewOf } from './core'
import type { OnWrite } from './host'
import { withLock } from '../../node-host/lock'
import { readState, statePath } from './state'
import { CODEX } from './texts'

/** The presses a Codex chat takes from another inbox. Codex has no call that resumes a stopped turn. */
export const CODEX_REMOTE_ACTIONS = REMOTE_ACTIONS.filter(action => action !== 'resume')

/** How long `SessionEnd` waits for the summary lock. Codex gives a hook 3 seconds. */
const END_LOCK_WAIT_MS = 1_000

const summaryLock = (dir: string, sessionId: string) => `${statePath(dir, sessionId)}.summary`

/**
 * Writes the session summary of each state written, from its newest saved state, inside Herdr or not. Hooks, updates
 * and the server run in separate processes, so each write holds the session's summary lock and reads the state inside
 * it. A chat `SessionEnd` ended gets none: a write that finds it ended, before or after writing, removes its summary, in
 * case the hook's removal did not run or a write landed after it. `pid` is the Codex process the chat runs in, when this
 * process knows it.
 * `outcomes` holds the presses from scoped inboxes this process applied. Undefined when `env` names no state folder.
 */
export function summaryOnWrite(
  env: NodeJS.ProcessEnv,
  dir: string,
  now: () => number,
  pid: Promise<number | null> | number | null,
  outcomes: PressOutcomes | null = null,
  log = herdrLog(dir),
): OnWrite | undefined {
  const folder = localStateFolder(env)
  if (!folder) return undefined
  const files = summaryFiles(log)

  return async written => {
    const id = written.sessionId
    await withLock(summaryLock(dir, id), async () => {
      const s = await readState(dir, id)
      if (s.endedAt === null) {
        const at = now()
        const source = {
          client: 'codex' as const,
          sessionId: id,
          agent: CODEX.agent,
          projectFolder: s.root || null,
          remoteActions: CODEX_REMOTE_ACTIONS,
          openDialog: null,
          env,
        }
        await writeSessionSummary(files, folder, source, s, viewOf(s, at), at, await pid, outcomes?.of(id) ?? {})
      }
      const isEnded = s.endedAt !== null || (await readState(dir, id)).endedAt !== null
      if (isEnded) await removeSessionSummary(files, folder, 'codex', id)
    })
  }
}

/**
 * Removes the chat's session summary as `SessionEnd` ends it, after it saved `endedAt`. When the summary lock stays
 * busy past `END_LOCK_WAIT_MS`, it removes the summary without the lock: the writer holding it removes the summary
 * again once it reads `endedAt`.
 */
export async function removeCodexSummary(env: NodeJS.ProcessEnv, dir: string, sessionId: string): Promise<void> {
  const folder = localStateFolder(env)
  if (!folder) return
  let isRemoved = false
  const remove = async () => {
    await removeSessionSummary(summaryFiles(herdrLog(dir)), folder, 'codex', sessionId)
    isRemoved = true
  }
  await withLock(summaryLock(dir, sessionId), remove, END_LOCK_WAIT_MS).catch(() => undefined)
  if (!isRemoved) await remove()
}

/** Removes what ended processes left in the local state folder, as `sweepLocalState` says. */
export async function sweepCodexState(env: NodeJS.ProcessEnv, log: (text: string) => void): Promise<void> {
  const folder = localStateFolder(env)
  if (folder) await sweepLocalState(summaryFiles(log), folder, Date.now())
}

/** Runs each of `writes` on every state written, or is undefined when none is given. */
export function eachOnWrite(...writes: (OnWrite | undefined)[]): OnWrite | undefined {
  const given = writes.filter((w): w is OnWrite => w !== undefined)
  if (given.length === 0) return undefined

  return async s => {
    await Promise.all(given.map(w => w(s)))
  }
}
