import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { Run } from '../../core/domain/gh'
import { pressFolder } from '../../core/remote/herdr'
import type { HerdrTarget } from '../../core/remote/herdr'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { followPresses, isPublishedHere, pressDrainer } from '../../core/remote/herdr-app'
import { PRESS_POLL_MS } from '../../core/remote/herdr-app'
import type { PressFound, StartedFile } from '../../core/remote/herdr-app'
import { hasLateChanged, pressReads } from '../../core/remote/press-reads'
import type { PressReads } from '../../core/remote/press-reads'
import type { HerdrModResult } from '../../core/remote/herdr-install'
import { startInHerdrApp } from '../../core/remote/herdr-start'
import { localPressFolder } from '../../core/remote/local-provider'
import { isSummaryHere, localPressDrainer } from '../../core/remote/local-press'
import type { LocalPressOutcome } from '../../core/domain/session-tree'
import { pressFiles, startFiles, unrefEvery, watchedPresses } from '../../node-host/press-files'
import { sessionIdOf } from './host-context'
import type { OmpContext } from './host-context'

/**
 * In a Herdr app terminal, keeps the inbox's mod in the app current with the copy beside the bundle, in
 * `dist/herdr-mod`, and removes the published sessions no live terminal can show, as `startInHerdrApp` says. Does
 * nothing outside an app terminal.
 */
export async function startOmpInHerdrApp(
  target: HerdrTarget | null,
  run: Run,
  log: (text: string) => void,
): Promise<HerdrModResult | null> {
  if (target?.kind !== 'terminal') return null
  return startInHerdrApp(run, startFiles, target, bundledHerdrMod(), Date.now(), log)
}

/** The copy of the inbox's Herdr mod beside the bundle. */
export const bundledHerdrMod = () => join(dirname(fileURLToPath(import.meta.url)), 'herdr-mod')

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** How omp follows the presses the Herdr look and scoped inboxes write for the session it shows. */
export type OmpPresses = {
  /** Applies the presses for the session `ctx` shows, from now until the next `follow` or `stop`. */
  follow(ctx: OmpContext): void
  /** Reads the followed press folders now, as when the session's summary first names this omp. */
  wake(): void
  /** When omp last read the Herdr look's presses for the session it follows, or undefined outside an app terminal. */
  herdrReadAt(): number | undefined
  stop(): void
}

/** How omp applies a press file: the Herdr look's, or a scoped inbox's, whose outcome it records. */
type OmpPressCalls = {
  herdrFile(ctx: OmpContext, file: HerdrFile): Promise<StartedFile>
  localPress(ctx: OmpContext, file: HerdrFile): Promise<StartedFile>
  record(sessionId: string, id: string, outcome: LocalPressOutcome): void
  /** Writes the session's summary once the presses it took are applied, and resolves once it is written. */
  settled(sessionId: string): Promise<unknown>
  /** Publishes the session again, as when its Herdr press reads went late or came back. */
  republish(sessionId: string): void
}

/**
 * Applies the presses for the session omp shows: in a Herdr app terminal, those the Herdr look writes, and with a state
 * folder, those a scoped inbox writes to `<stateFolder>/presses/<session>` while the session's summary names this omp.
 * Each press folder is read at once, again once its watcher starts and half a second after that, on each change, at
 * each `wake`, and every `PRESS_POLL_MS` in case the watcher missed a press.
 */
export function ompPresses(
  target: HerdrTarget | null,
  stateFolder: string | null,
  calls: OmpPressCalls,
  log: (text: string) => void,
  now = Date.now,
): OmpPresses {
  let stops: (() => void)[] = []
  let generation = 0
  let herdrReads: PressReads | null = null
  const wakes = new Set<() => void>()

  const stop = () => {
    generation++
    for (const each of stops) each()
    stops = []
  }
  const wakesOf = (folder: string, isPrivate: boolean) => (wake: () => void) => {
    const stopWatch = watchedPresses(folder, false, isPrivate, log)(wake)
    wakes.add(wake)
    return () => {
      wakes.delete(wake)
      stopWatch()
    }
  }
  const follow = (
    folderOf: () => string,
    drain: (folder: string, found: PressFound) => Promise<void>,
    isPrivate: boolean,
    read?: () => void,
  ) => {
    let folder: string
    try {
      folder = folderOf()
    } catch (err) {
      return log(`Presses not read: ${message(err)}`)
    }
    stops.push(followPresses(found => drain(folder, found), wakesOf(folder, isPrivate), unrefEvery, log, read))
  }

  return {
    follow: ctx => {
      stop()
      const id = sessionIdOf(ctx)
      const mine = generation
      const isCurrent = (sessionId: string) => generation === mine && id === sessionId && sessionIdOf(ctx) === id
      herdrReads = null
      if (target?.kind === 'terminal' && target.appHome) {
        const { appHome, terminal } = target
        const reads = pressReads(now())
        herdrReads = reads
        stops.push(unrefEvery(PRESS_POLL_MS, () => hasLateChanged(reads, now()) && calls.republish(id)))
        const drain = pressDrainer(
          pressFiles,
          sessionId => isPublishedHere(path => readFile(path, 'utf8'), appHome, sessionId, 'omp', terminal),
          (id, file) => (isCurrent(id) ? calls.herdrFile(ctx, file) : Promise.resolve(null)),
          log,
        )
        follow(
          () => pressFolder(appHome, id),
          (folder, found) => drain(folder, id, found),
          false,
          () => (reads.at = now()),
        )
      }
      if (stateFolder) {
        const drain = localPressDrainer(
          pressFiles,
          sessionId => isSummaryHere(path => readFile(path, 'utf8'), stateFolder, 'omp', sessionId, process.pid),
          (id, file) => (isCurrent(id) ? calls.localPress(ctx, file) : Promise.resolve(null)),
          calls.record,
          sessionId => calls.settled(sessionId),
          log,
        )
        follow(
          () => localPressFolder(stateFolder, id),
          (folder, found) => drain(folder, id, found),
          true,
        )
      }
    },
    wake: () => {
      for (const wake of wakes) wake()
    },
    herdrReadAt: () => herdrReads?.at,
    stop,
  }
}
