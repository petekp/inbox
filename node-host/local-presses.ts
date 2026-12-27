import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { ClientId } from '../core/domain/client-features'
import type { LocalPressOutcome } from '../core/domain/session-tree'
import { followPresses } from '../core/remote/herdr-app'
import type { PressFound, StartedFile } from '../core/remote/herdr-app'
import type { HerdrFile } from '../core/remote/herdr-press-file'
import { isSummaryHere, localPressDrainer } from '../core/remote/local-press'
import { localPressFolder, localStateFolder, localSummariesFolder } from '../core/remote/local-provider'
import type { PressOutcomes } from '../core/remote/session-summary'
import { isSessionFile } from '../core/view/session-files'
import { pressFiles, unrefEvery, watchedPresses } from './press-files'

/**
 * Applies one press a scoped inbox wrote for a chat, and passes its outcome to `record`, by the press's id. Null leaves
 * the press for the next reader, as `ApplyPress` says.
 */
export type LocalApply = (
  sessionId: string,
  file: HerdrFile,
  record: (pressId: string, outcome: LocalPressOutcome) => void,
) => Promise<StartedFile | null>

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Applies the presses scoped inboxes write for the `host` chats whose summary names `pid`, in or out of Herdr, and
 * keeps each press's outcome in `outcomes`. After a drain that took a press, `settled` writes the chat's summary with
 * it. The presses folder is read at once, again once its watcher starts and half a second after that, on each change,
 * at each change to the summaries folder, and every `PRESS_POLL_MS`. A chat's summary is first written by its
 * SessionStart hook in another process, so the server learns that a summary now names its host process only from that
 * folder. Returns how to stop, or null when `env` names no state folder.
 */
export function followLocalPresses(
  env: NodeJS.ProcessEnv,
  host: ClientId,
  apply: LocalApply,
  outcomes: PressOutcomes,
  settled: ((sessionId: string) => Promise<unknown>) | undefined,
  pid: Promise<number | null>,
  log: (text: string) => void,
): (() => void) | null {
  const folder = localStateFolder(env)
  if (!folder) return null
  const root = join(folder, 'presses')
  const record = (id: string) => (pressId: string, outcome: LocalPressOutcome) => outcomes.add(id, pressId, outcome)
  const drain = localPressDrainer(
    pressFiles,
    async id => isSummaryHere(path => readFile(path, 'utf8'), folder, host, id, await pid),
    (id, file) => apply(id, file, record(id)),
    (id, pressId, outcome) => outcomes.add(id, pressId, outcome),
    settled ?? (async () => undefined),
    log,
  )
  let stopped = false
  const drainAll = async (found: PressFound) => {
    const folders = await readdir(root, { withFileTypes: true }).catch(() => [])
    if (stopped) return
    const ids = folders.filter(entry => entry.isDirectory() && isSessionFile(`${entry.name}.json`)).map(e => e.name)
    const drains = await Promise.allSettled(ids.map(id => drain(localPressFolder(folder, id), id, found)))
    for (const d of drains) if (d.status === 'rejected') log(`Presses not read: ${message(d.reason)}`)
  }

  const watches = [
    watchedPresses(root, true, true, log),
    watchedPresses(localSummariesFolder(folder), false, true, log),
  ]
  const wakes = (wake: () => void) => {
    const stops = watches.map(watched => watched(wake))
    return () => {
      for (const stop of stops) stop()
    }
  }

  const stop = followPresses(drainAll, wakes, unrefEvery, log)
  return () => {
    stopped = true
    stop()
  }
}
