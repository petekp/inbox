import { CODEX_REMOTE_ACTIONS } from './summary'
import { codexCommandStore } from './command-log'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { isPrFetchRunning, statePath, readState, updateState } from './state'
import { tryWithLock } from '../../node-host/lock'
import { herdrLog } from '../../node-host/herdr-log'
import { herdrPublisher } from '../../node-host/herdr-publish'
import type { SessionState } from './state'
import { SETTLE_WINDOW_MS } from './settle'
import { CODEX } from './texts'
import type { Run } from '../../core/domain/gh'
import type { SessionHost } from '../../core/runtime/session-host'

/** Reports each state written to the session's Herdr pane, from `herdrOnWrite`. */
export type OnWrite = (s: SessionState) => Promise<void>

/**
 * The members that read and change one session's file. The update lock is a `.updating` file beside it. With `onWrite`,
 * each change sets the state's `writtenAt` for the report, even a change that changes nothing else. Without it, a
 * change that changes nothing writes nothing.
 */
export function codexStore(
  dir: string,
  sessionId: string,
  now: () => number,
  onWrite?: OnWrite,
): Pick<SessionHost<SessionState>, 'now' | 'read' | 'readDurable' | 'update' | 'exclusive'> {
  return {
    now,
    read: () => readState(dir, sessionId),
    readDurable: () => readState(dir, sessionId),
    update: async change => {
      const s = await updateState(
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

/**
 * Reports each written state to the Herdr pane or app terminal in `env`, or is undefined when `env` names neither, as
 * `herdrPublisher` says. Codex runs a hook with its own environment, so the hooks of a Codex CLI in Herdr, and the
 * update a hook starts, know where they run. The MCP server gets the app terminal's variables from `.mcp.json`, so it
 * reports there too, but never to a pane. Problems go to `log`.
 */
export function herdrOnWrite(
  env: NodeJS.ProcessEnv,
  run: Run,
  dir: string,
  now: () => number,
  log = herdrLog(dir),
): OnWrite | undefined {
  return herdrPublisher<SessionState>(
    env,
    run,
    dir,
    now,
    {
      read: id => readState(dir, id),
      save: (id, change) => updateState(dir, id, change, now),
      commands: id => codexCommandStore(dir, id, now),
      source: s => ({
        host: 'codex',
        agent: CODEX.agent,
        remoteActions: CODEX_REMOTE_ACTIONS,
        projectFolder: s.root,
        isFetchingPrs: isPrFetchRunning(s),
        turnReadFailedAt: s.turnReadFailedAt,
        hooksTrust: s.hooksTrust,
        version: VERSION,
      }),
      dialogs: () => [],
      settleWindowMs: SETTLE_WINDOW_MS,
      pluginRoot: dirname(dirname(fileURLToPath(import.meta.url))),
    },
    log,
  )
}
