import type { Run } from '../../core/domain/gh'
import { REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import type { PressOutcomes } from '../../core/remote/session-summary'
import type { SessionHost } from '../../core/runtime/session-host'
import { SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import type { Dialog } from '../../types'
import { herdrPublisher } from '../../node-host/herdr-publish'
import { tryWithLock } from '../../node-host/lock'
import { isPidRunning } from '../../node-host/pid'
import { lockedCommandStore, statePath } from '../../node-host/session-state'
import { removeEndedSummary, summaryPublisher } from '../../node-host/summary-publish'
import { agyStore } from './state'
import type { AgyState } from './state'
import { ANTIGRAVITY } from './texts'

/** Reports each state written to the session's Herdr terminal and its session summary. */
export type OnWrite = (s: AgyState) => Promise<void>

/** How long a settled row stays in place before Done tells the agent. The Herdr look draws it, as for omp. */
export const SETTLE_WINDOW_MS = SETTLED_MS

/** The presses another inbox may make. agy resumes a stopped turn when it is sent a message, so Resume is one. */
export const AGY_REMOTE_ACTIONS = REMOTE_ACTIONS

/**
 * The members that read and change one session's file. The update lock is a `.updating` file beside it. With `onWrite`,
 * each change sets the state's `writtenAt` for the report, even a change that changes nothing else. Without it, a
 * change that changes nothing writes nothing.
 */
export function antigravityStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onWrite?: OnWrite,
): Pick<SessionHost<AgyState>, 'now' | 'read' | 'readDurable' | 'update' | 'exclusive'> {
  return {
    now,
    read: () => agyStore.readState(dir, sessionId),
    readDurable: () => agyStore.readState(dir, sessionId),
    update: async change => {
      const s = await agyStore.updateState(
        dir,
        sessionId,
        onWrite
          ? async current => ({ ...(await change(current)), writtenAt: Math.max(now(), (current.writtenAt ?? 0) + 1) })
          : change,
        now,
      )
      await onWrite?.(s)

      return s
    },
    exclusive: fn => tryWithLock(`${statePath(dir, sessionId)}.updating`, fn),
  }
}

/** agy's open dialog as the Herdr sidebar line names it. */
function dialogsOf(s: AgyState): Dialog[] {
  return s.openDialog ? [{ kind: s.openDialog.kind, text: s.openDialog.text, key: `agy:${s.openDialog.since}` }] : []
}

const isPrFetchRunning = (s: AgyState) => s.prFetchPid !== undefined && isPidRunning(s.prFetchPid)

/** Publishes each written state for the Herdr look, as `herdrPublisher` says. Undefined outside Herdr. */
export function herdrOnWrite(
  env: NodeJS.ProcessEnv,
  run: Run,
  dir: string,
  now: () => number,
  pluginRoot: string,
  version: string,
): OnWrite | undefined {
  return herdrPublisher<AgyState>(env, run, dir, now, {
    read: id => agyStore.readState(dir, id),
    save: (id, change) => agyStore.updateState(dir, id, change, now),
    commands: id => lockedCommandStore(dir, id, now),
    source: s => ({
      host: 'antigravity',
      agent: ANTIGRAVITY.agent,
      remoteActions: AGY_REMOTE_ACTIONS,
      projectFolder: s.root ?? undefined,
      isFetchingPrs: isPrFetchRunning(s),
      ...(s.openDialog && { openDialog: s.openDialog.kind, openDialogText: s.openDialog.text }),
      version,
    }),
    dialogs: dialogsOf,
    settleWindowMs: SETTLE_WINDOW_MS,
    pluginRoot,
  })
}

/** Writes the session summary of each state written, as `summaryPublisher` says. `pid` is the agy process. */
export function summaryOnWrite(
  env: NodeJS.ProcessEnv,
  dir: string,
  now: () => number,
  pid: number | null,
  outcomes: PressOutcomes | null = null,
): OnWrite | undefined {
  return summaryPublisher<AgyState>(
    env,
    dir,
    now,
    {
      client: 'antigravity',
      agent: ANTIGRAVITY.agent,
      remoteActions: AGY_REMOTE_ACTIONS,
      read: id => agyStore.readState(dir, id),
      projectFolder: s => s.root,
      openDialog: s => (s.openDialog ? { kind: s.openDialog.kind, text: s.openDialog.text } : null),
      view: (s, at) => sessionView(s, at, SETTLE_WINDOW_MS),
    },
    pid,
    outcomes,
  )
}

/** How long a session's end waits for the summary lock, well inside agy's 30-second hook limit. */
const END_LOCK_WAIT_MS = 1_000

/** Removes a session's summary as it ends, as `removeEndedSummary` says. */
export function removeAgySummary(env: NodeJS.ProcessEnv, dir: string, sessionId: string): Promise<void> {
  return removeEndedSummary(env, dir, 'antigravity', sessionId, END_LOCK_WAIT_MS)
}
