import { watch } from 'node:fs'
import type { FSWatcher } from 'node:fs'
import { lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type { Run } from '../../core/domain/gh'
import { herdrAppHome, herdrTarget } from '../../core/remote/herdr'
import { answerHerdrAsk, herdrAskInApp } from '../../core/remote/herdr-ask'
import type { ModFiles } from '../../core/remote/herdr-install'
import { startInHerdrApp } from '../../core/remote/herdr-start'
import type { SweepFiles } from '../../core/remote/herdr-sweep'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { followPresses, isPublishedHere, pressDrainer, pressFileProblem } from '../../core/remote/herdr-app'
import type { PressFiles, PressFound, StartedFile } from '../../core/remote/herdr-app'
import { isSessionFile } from '../../core/view/session-files'
import { readClaim, runsHere } from './herdr-terminal'
import { isPidRunning } from '../../node-host/pid'

const pressFiles: PressFiles = {
  list: folder => readdir(folder),
  read: async path => {
    const problem = pressFileProblem(await stat(path))
    if (problem) throw new Error(problem)

    return readFile(path, 'utf8')
  },
  move: (from, to) => rename(from, to),
  remove: path => rm(path, { force: true }),
}

export const startFiles: ModFiles & SweepFiles = {
  kind: path =>
    lstat(path).then(
      s => (s.isSymbolicLink() ? 'link' : s.isDirectory() ? 'folder' : s.isFile() ? 'file' : 'other'),
      () => null,
    ),
  read: path => readFile(path, 'utf8'),
  write: async (path, text) => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, text)
  },
  makeFolder: async path => void (await mkdir(path, { recursive: true })),
  move: (from, to) => rename(from, to),
  remove: path => rm(path, { force: true }),
  removeFolder: path => rm(path, { recursive: true, force: true }),
  list: async folder =>
    (await readdir(folder, { withFileTypes: true })).filter(e => e.isFile() || e.isDirectory()).map(e => e.name),
}

/**
 * In a Herdr app terminal, keeps the inbox's mod in the app current with the copy in `bundledFolder`, and removes the
 * published sessions no live terminal can show, as `startInHerdrApp` says. Does nothing outside an app terminal.
 */
export async function startCodexInHerdrApp(
  env: NodeJS.ProcessEnv,
  run: Run,
  bundledFolder: string,
  log: (text: string) => void,
): Promise<void> {
  const target = herdrTarget(env)
  if (target?.kind === 'terminal') await startInHerdrApp(run, startFiles, target, bundledFolder, Date.now(), log)
}

/**
 * The question the Codex app's tab asks before it installs the inbox's Herdr mod, and its answer. It asks when the
 * Herdr app's settings folder exists, the mod is missing and no host has saved an answer.
 */
export function codexHerdrAsk(env: NodeJS.ProcessEnv, bundledFolder: string) {
  const appHome = herdrAppHome(env)
  const asked = () => (appHome ? herdrAskInApp(startFiles, appHome, env.HOME) : Promise.resolve(null))

  return {
    view: asked,
    answer: async (isYes: boolean) => {
      const ask = await asked()
      if (!ask) return { ask: null, failure: null }

      return answerHerdrAsk(startFiles, ask, bundledFolder, isYes, Date.now(), 'Run /inbox herdr in Claude Code or omp')
    },
  }
}

export type CodexHerdrAsk = ReturnType<typeof codexHerdrAsk>

/** The Codex session that runs in this Herdr app terminal, from the terminal's claim. Undefined outside an app terminal. */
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
 * In a Herdr app terminal, applies the presses the Herdr look writes for the Codex sessions this terminal publishes,
 * with `apply`. The server cannot tell which session it serves until a tool call names one, so a session is this
 * terminal's when its published file names Codex and this terminal, and `runsHere` says so of the terminal's claim in
 * `dir`. A press for a session that ended there then waits until the next session's start removes it. The presses folder is read at once, again once
 * its watcher starts, on each change, and every `PRESS_POLL_MS` in case the watcher missed a press. Returns how to stop,
 * or null outside an app terminal.
 */
export function followCodexPresses(
  env: NodeJS.ProcessEnv,
  dir: string,
  apply: (sessionId: string, file: HerdrFile) => Promise<StartedFile>,
  log: (text: string) => void,
): (() => void) | null {
  const target = herdrTarget(env)
  if (target?.kind !== 'terminal' || !target.appHome) return null
  const { appHome, terminal } = target
  const root = join(appHome, 'inbox', 'presses')

  const drain = pressDrainer(
    pressFiles,
    async id =>
      (await isPublishedHere(path => readFile(path, 'utf8'), appHome, id, 'codex', terminal)) &&
      runsHere(await readClaim(dir, terminal), id, isPidRunning),
    apply,
    log,
  )
  const drainAll = async (found: PressFound) => {
    const folders = await readdir(root, { withFileTypes: true }).catch(() => [])
    const ids = folders.filter(entry => entry.isDirectory() && isSessionFile(`${entry.name}.json`)).map(e => e.name)
    const drains = await Promise.allSettled(ids.map(id => drain(appHome, id, found)))
    for (const d of drains) if (d.status === 'rejected') log(`Herdr presses not read: ${message(d.reason)}`)
  }
  const watchFolder = (wake: () => void) => {
    let isStopped = false
    let watcher: FSWatcher | null = null
    void mkdir(root, { recursive: true })
      .then(() => {
        if (isStopped) return
        watcher = watch(root, { recursive: true }, () => wake())
        watcher.on('error', err => log(`Herdr presses not watched: ${message(err)}`))
        wake()
      })
      .catch((err: unknown) => log(`Herdr presses not watched: ${message(err)}`))

    return () => {
      isStopped = true
      watcher?.close()
    }
  }

  return followPresses(
    drainAll,
    watchFolder,
    (ms, fn) => {
      const timer = setInterval(fn, ms)
      timer.unref()
      return () => clearInterval(timer)
    },
    log,
  )
}

/**
 * In a Herdr app terminal, calls `heard` with each Codex session this terminal publishes whose state file in `dir`
 * changed, as when a hook saved it. Returns how to stop, or null outside an app terminal.
 */
export function followCodexSaves(
  env: NodeJS.ProcessEnv,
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
    void isPublishedHere(path => readFile(path, 'utf8'), appHome, id, 'codex', terminal).then(isHere => {
      if (isHere) heard(id)
    })
  }
  let isStopped = false
  let watcher: FSWatcher | null = null
  void mkdir(root, { recursive: true })
    .then(() => {
      if (isStopped) return
      watcher = watch(root, (_event, name) => onChange(name))
      watcher.on('error', err => log(`Codex saves not watched: ${message(err)}`))
    })
    .catch((err: unknown) => log(`Codex saves not watched: ${message(err)}`))

  return () => {
    isStopped = true
    watcher?.close()
  }
}
