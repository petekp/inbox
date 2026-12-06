import { herdrTarget } from '../../core/remote/herdr'
import { registryFolder, registryHerdr, writeRegistryEntry } from '../../core/runtime/session-registry'
import { herdrLog } from '../../node-host/herdr-log'
import { registryFiles } from '../../node-host/registry'
import { viewOf } from './core'
import type { OnWrite } from './host'
import { readState } from './state'
import { CODEX } from './texts'

/**
 * Writes the session registry entry of each state written, from its newest saved state, inside Herdr or not. `pid`
 * is the Codex process the session runs in, when this process knows it. Undefined when `env` names no state folder.
 */
export function registryOnWrite(
  env: NodeJS.ProcessEnv,
  dir: string,
  now: () => number,
  pid: number | null,
  log = herdrLog(dir),
): OnWrite | undefined {
  const folder = registryFolder(env)
  if (!folder) return undefined
  const files = registryFiles(log)
  const herdr = registryHerdr(herdrTarget(env))

  return async written => {
    const s = await readState(dir, written.sessionId)
    const at = now()
    await writeRegistryEntry(
      files,
      folder,
      { host: 'codex', sessionId: s.sessionId, agent: CODEX.agent, projectFolder: s.root, version: VERSION, herdr },
      s,
      viewOf(s, at),
      at,
      pid,
    )
  }
}

/** Runs each of `writes` on every state written, or is undefined when none is given. */
export function eachOnWrite(...writes: (OnWrite | undefined)[]): OnWrite | undefined {
  const given = writes.filter((w): w is OnWrite => w !== undefined)
  if (given.length === 0) return undefined

  return async s => {
    await Promise.all(given.map(w => w(s)))
  }
}
