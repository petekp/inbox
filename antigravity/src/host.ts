import type { Run } from '../../core/domain/gh'
import { RESUMING_REMOTE_ACTIONS } from '../../core/remote/remote-commands'
import type { PressOutcomes } from '../../core/remote/session-summary'
import { SETTLED_MS } from '../../core/view/timing'
import { sessionView } from '../../core/view/session-view'
import type { Dialog } from '../../types'
import { herdrPublisher } from '../../node-host/herdr-publish'
import { isPidRunning } from '../../node-host/pid'
import { lockedCommandStore } from '../../node-host/session-state'
import { summaryPublisher } from '../../node-host/summary-publish'
import { agyStore } from './state'
import type { AgyState } from './state'
import { ANTIGRAVITY } from './texts'

/** Reports each state written to the session's Herdr terminal and its session summary. */
export type OnWrite = (s: AgyState) => Promise<void>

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
      remoteActions: RESUMING_REMOTE_ACTIONS,
      projectFolder: s.root ?? undefined,
      isFetchingPrs: isPrFetchRunning(s),
      ...(s.openDialog && { openDialog: s.openDialog.kind, openDialogText: s.openDialog.text }),
      version,
    }),
    dialogs: dialogsOf,
    settleWindowMs: SETTLED_MS,
    pluginRoot,
    opensPanelAtFirstAsk: true,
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
      remoteActions: RESUMING_REMOTE_ACTIONS,
      read: id => agyStore.readState(dir, id),
      projectFolder: s => s.root,
      openDialog: s => (s.openDialog ? { kind: s.openDialog.kind, text: s.openDialog.text } : null),
      view: (s, at) => sessionView(s, at, SETTLED_MS),
    },
    pid,
    outcomes,
  )
}
