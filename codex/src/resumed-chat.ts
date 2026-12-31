import { existsSync } from 'node:fs'

import type { Run } from '../../core/domain/gh'
import { herdrTarget } from '../../core/remote/herdr'
import { herdrTerminal, readClaim } from '../../node-host/herdr-terminal'
import { sessionStore, statePath } from './state'
import type { SessionState } from './state'

const PS_TIMEOUT_MS = 5_000

/** The chat a `codex resume <id>` command line opens, or null for any other. */
export const resumedChatOf = (command: string): string | null =>
  /^\S*codex\s(?:.*?\s)?resume\s(?:.*?\s)?([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?:\s|$)/.exec(
    command.trim(),
  )?.[1] ?? null

type Resumed = {
  env: NodeJS.ProcessEnv
  run: Run
  dir: string
  codexPid: number | null
  now: () => number
  onWrite: (s: SessionState) => Promise<void>
  log: (text: string) => void
}

/**
 * Publishes the chat `codex resume <id>` opened in this Herdr app terminal, as Herdr opens each one after a restart.
 * Codex runs SessionStart only at the chat's first prompt, so nothing else would publish it until then. Does nothing
 * once a hook of this Codex process claimed the terminal, or for a chat the inbox never saw.
 */
export async function publishResumedChat({ env, run, dir, codexPid, now, onWrite, log }: Resumed): Promise<void> {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || codexPid === null) return
  const ps = await run(['ps', '-ww', '-o', 'args=', '-p', String(codexPid)], { cwd: '/', timeoutMs: PS_TIMEOUT_MS })
  const id = ps.code === 0 ? resumedChatOf(ps.stdout) : null
  if (id === null || !existsSync(statePath(dir, id))) return
  if ((await readClaim(dir, target.terminal))?.pid === codexPid) return
  await herdrTerminal(env, 'codex', run, dir, codexPid, log)?.start(id)
  await sessionStore(dir, id, now, onWrite).update(({ herdrReport: _, ...s }) => ({ ...s, endedAt: null }))
}
