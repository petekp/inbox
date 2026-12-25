import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ClientId } from '../core/domain/client-features'
import { herdrTarget, pressFolder } from '../core/remote/herdr'
import type { HerdrFile } from '../core/remote/herdr-press-file'
import { followPresses, isPublishedHere, pressDrainer } from '../core/remote/herdr-app'
import { isMissingFile } from '../core/remote/press-file-checks'
import type { PressFound, StartedFile } from '../core/remote/herdr-app'
import { isSessionFile } from '../core/view/session-files'
import { readClaim, runsHere } from './herdr-terminal'
import { isPidRunning } from './pid'
import { savedPressReads } from './press-reads-file'
import { pressFiles, unrefEvery, watchedPresses } from './press-files'

/** The session that runs in this Herdr app terminal, from the terminal's claim. Undefined outside an app terminal. */
export function herdrClaimedSession(env: NodeJS.ProcessEnv, dir: string): (() => Promise<string | null>) | undefined {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal') return undefined

  return async () => {
    const claim = await readClaim(dir, target.terminal)
    return claim && runsHere(claim, claim.sessionId, isPidRunning) ? claim.sessionId : null
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * In a Herdr app terminal, applies the presses the Herdr look writes for the `host` sessions this terminal publishes,
 * with `apply`. The server cannot tell which session it serves until a tool call names one, so a session is this
 * terminal's when its published file names `host` and this terminal, and `runsHere` says so of the terminal's claim in
 * `dir`. A press for a session that ended there then waits until the next session's start removes it. The presses
 * folder is read at once, again once its watcher starts and half a second after that, on each change, and every
 * `PRESS_POLL_MS` in case the watcher missed a press. After a read that listed every folder it had to, the time goes to
 * the terminal's file in `dir`, as `savedPressReads` says, and `republish` publishes the terminal's session again when
 * the reads went late or came back. Returns how to stop, or null outside an app terminal.
 */
export function followHerdrPresses(
  env: NodeJS.ProcessEnv,
  host: ClientId,
  dir: string,
  apply: (sessionId: string, file: HerdrFile) => Promise<StartedFile>,
  log: (text: string) => void,
  republish: (sessionId: string) => void = () => undefined,
): (() => void) | null {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || !target.appHome) return null
  const { appHome, terminal } = target
  const root = join(appHome, 'inbox', 'presses')

  const drain = pressDrainer(
    pressFiles,
    async id =>
      (await isPublishedHere(path => readFile(path, 'utf8'), appHome, id, host, terminal)) &&
      runsHere(await readClaim(dir, terminal), id, isPidRunning),
    apply,
    log,
  )
  const drainAll = async (found: PressFound) => {
    const folders = await readdir(root, { withFileTypes: true }).catch((err: unknown) => {
      if (isMissingFile(err)) return []
      throw err
    })
    const ids = folders.filter(entry => entry.isDirectory() && isSessionFile(`${entry.name}.json`)).map(e => e.name)
    const drains = await Promise.allSettled(ids.map(id => drain(pressFolder(appHome, id), id, found)))
    const failures = drains.flatMap(d => (d.status === 'rejected' ? [message(d.reason)] : []))
    if (failures.length > 0) throw new Error(failures.join('; '))
  }
  const claimed = herdrClaimedSession(env, dir)
  const reads = savedPressReads(dir, terminal, () => void claimed?.().then(id => id && republish(id)), log)
  const stop = followPresses(drainAll, watchedPresses(root, true, false, log), unrefEvery, log, reads.read)

  return () => {
    stop()
    reads.stop()
  }
}

/**
 * In a Herdr app terminal, calls `heard` with each `host` session this terminal publishes whose state file in `dir`
 * changed, as when a hook saved it. Returns how to stop, or null outside an app terminal.
 */
export function followHerdrSaves(
  env: NodeJS.ProcessEnv,
  host: ClientId,
  dir: string,
  heard: (sessionId: string) => void,
  log: (text: string) => void,
): (() => void) | null {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || !target.appHome) return null
  const { appHome, terminal } = target
  const root = join(dir, 'sessions')
  const onChange = (name: string | null) => {
    if (!name || !isSessionFile(name)) return
    const id = name.slice(0, -'.json'.length)
    void isPublishedHere(path => readFile(path, 'utf8'), appHome, id, host, terminal).then(isHere => {
      if (isHere) heard(id)
    })
  }
  let isStopped = false
  let watcher: FSWatcher | null = null
  void mkdir(root, { recursive: true })
    .then(() => {
      if (isStopped) return
      watcher = watch(root, (_event, name) => onChange(name))
      watcher.on('error', err => log(`Saves of ${host} sessions not watched: ${message(err)}`))
    })
    .catch((err: unknown) => log(`Saves of ${host} sessions not watched: ${message(err)}`))

  return () => {
    isStopped = true
    watcher?.close()
  }
}

/**
 * Watches `dir/sessions` for any `host` session state file change, as when a hook saved it, without requiring a Herdr
 * terminal. Used by desktop MCP App hosts such as Antigravity desktop.
 */
export function followSessionSaves(
  dir: string,
  host: ClientId,
  heard: (sessionId: string) => void,
  log: (text: string) => void,
): () => void {
  const root = join(dir, 'sessions')
  let isStopped = false
  let watcher: FSWatcher | null = null
  void mkdir(root, { recursive: true })
    .then(() => {
      if (isStopped) return
      watcher = watch(root, (_event, name) => {
        if (!name || !isSessionFile(name)) return
        heard(name.slice(0, -'.json'.length))
      })
      watcher.on('error', err => log(`Saves of ${host} sessions not watched: ${message(err)}`))
    })
    .catch((err: unknown) => log(`Saves of ${host} sessions not watched: ${message(err)}`))

  return () => {
    isStopped = true
    watcher?.close()
  }
}
