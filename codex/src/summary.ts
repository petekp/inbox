import { localStateFolder } from '../../core/remote/local-provider'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import { removeSessionSummary, sweepLocalState } from '../../core/remote/session-summary'
import type { PressOutcomes } from '../../core/remote/session-summary'
import { herdrLog } from '../../node-host/herdr-log'
import { summaryFiles } from '../../node-host/summary-files'
import { summaryLock, summaryPublisher } from '../../node-host/summary-publish'
import { viewOf } from './core'
import type { OnWrite } from './host'
import { withLock } from '../../node-host/lock'
import { readState } from './state'
import type { SessionState } from './state'
import { CODEX } from './texts'

export { eachOnWrite } from '../../node-host/summary-publish'

/** The presses a Codex chat takes from another inbox. Codex has no call that resumes a stopped turn. */
export const CODEX_REMOTE_ACTIONS = REMOTE_ACTIONS.filter(action => action !== 'resume')

/** How long `SessionEnd` waits for the summary lock. Codex gives a hook 3 seconds. */
const END_LOCK_WAIT_MS = 1_000

/**
 * Writes the session summary of each state written, as `summaryPublisher` says. A chat `SessionEnd` ended gets none.
 * `pid` is the Codex process the chat runs in, when this process knows it. Undefined when `env` names no state folder.
 */
export function summaryOnWrite(
  env: NodeJS.ProcessEnv,
  dir: string,
  now: () => number,
  pid: Promise<number | null> | number | null,
  outcomes: PressOutcomes | null = null,
  log = herdrLog(dir),
): OnWrite | undefined {
  return summaryPublisher<SessionState>(
    env,
    dir,
    now,
    {
      client: 'codex',
      agent: CODEX.agent,
      remoteActions: CODEX_REMOTE_ACTIONS,
      read: id => readState(dir, id),
      projectFolder: s => s.root || null,
      openDialog: () => null,
      view: (s, at) => viewOf(s, at),
    },
    pid,
    outcomes,
    log,
  )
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
