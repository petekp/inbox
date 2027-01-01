import { localStateFolder } from '../../core/remote/local-provider'
import { CANCEL_NAMES_PRESS, DISMISS_PR_ASK, REMOTE_ACTIONS, REPLY_TO_CHOICE } from '../../core/remote/remote-actions'
import { sweepLocalState } from '../../core/remote/session-summary'
import type { PressOutcomes } from '../../core/remote/session-summary'
import { herdrLog } from '../../node-host/herdr-log'
import { summaryFiles } from '../../node-host/summary-files'
import { summaryPublisher } from '../../node-host/summary-publish'
import { viewOf } from './core'
import type { OnWrite } from './host'
import { readState } from './state'
import type { SessionState } from './state'
import { CODEX } from './texts'

/** The presses a Codex chat takes from another inbox. Codex has no call that resumes a stopped turn. */
export const CODEX_REMOTE_ACTIONS: readonly string[] = [
  ...REMOTE_ACTIONS.filter(action => action !== 'resume'),
  REPLY_TO_CHOICE,
  DISMISS_PR_ASK,
  CANCEL_NAMES_PRESS,
]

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

/** Removes what ended processes left in the local state folder, as `sweepLocalState` says. */
export async function sweepCodexState(env: NodeJS.ProcessEnv, log: (text: string) => void): Promise<void> {
  const folder = localStateFolder(env)
  if (folder) await sweepLocalState(summaryFiles(log), folder, Date.now())
}
