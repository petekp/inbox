import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ClientId } from '../core/domain/client-features'
import type { SessionSummary } from '../core/domain/session-tree'
import { localStateFolder, localSummariesFolder, readLocalSummary } from '../core/remote/local-provider'
import { unrefEvery } from './press-files'

/** How often a server looks at the chats whose summary says that a turn runs. */
export const RUNNING_LOOK_MS = 30_000

/**
 * Calls `look` every `RUNNING_LOOK_MS` with each `client` chat whose summary says that a turn runs in process `pid`,
 * for a host that runs no hook when the person stops a turn. Each server of that process looks, so `look` must be safe
 * to run in several at once. Returns how to stop, or null when `env` names no state folder.
 */
export function followRunningChats(
  env: NodeJS.ProcessEnv,
  client: ClientId,
  pid: Promise<number | null>,
  look: (sessionId: string) => void,
  every = unrefEvery,
): (() => void) | null {
  const folder = localStateFolder(env)
  if (!folder) return null
  const summaries = localSummariesFolder(folder)
  let isStopped = false

  const check = async () => {
    const here = await pid
    const names = here === null ? [] : await readdir(summaries).catch(() => [])
    const ofClient = names.filter(name => name.startsWith(`${client}-`) && name.endsWith('.json'))
    const isRunningHere = (s: SessionSummary | null) => s?.client === client && s.pid === here && s.isTurnRunning
    for (const name of ofClient) {
      const summary = readLocalSummary(await readFile(join(summaries, name), 'utf8').catch(() => null))
      if (!isStopped && summary && isRunningHere(summary)) look(summary.sessionId)
    }
  }
  const stop = every(RUNNING_LOOK_MS, () => void check())

  return () => {
    isStopped = true
    stop()
  }
}
