import { CODEX_REMOTE_ACTIONS } from './summary'
import { lockedCommandStore } from '../../node-host/session-state'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { isPrFetchRunning, readState, updateState } from './state'
import { herdrLog } from '../../node-host/herdr-log'
import { herdrPublisher } from '../../node-host/herdr-publish'
import type { SessionState } from './state'
import { SETTLE_WINDOW_MS } from './settle'
import { CODEX } from './texts'
import type { Run } from '../../core/domain/gh'

/** Reports each state written to the session's Herdr pane, from `herdrOnWrite`. */
export type OnWrite = (s: SessionState) => Promise<void>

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
      commands: id => lockedCommandStore(dir, id, now),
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
      opensPanelAtFirstAsk: true,
    },
    log,
  )
}
