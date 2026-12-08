import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { LocalPressOutcome } from '../../core/domain/session-tree'
import { followPresses } from '../../core/remote/herdr-app'
import type { PressFound, StartedFile } from '../../core/remote/herdr-app'
import type { HerdrFile } from '../../core/remote/herdr-press-file'
import { isSummaryHere, localPressDrainer } from '../../core/remote/local-press'
import { localPressFolder, localStateFolder } from '../../core/remote/local-provider'
import type { PressOutcomes } from '../../core/remote/session-summary'
import { isSessionFile } from '../../core/view/session-files'
import { pressFiles, unrefEvery, watchedPresses } from '../../node-host/press-files'

/** Applies one press a scoped inbox wrote for a chat, and passes its outcome to `record`, by the press's id. */
export type LocalApply = (
  sessionId: string,
  file: HerdrFile,
  record: (pressId: string, outcome: LocalPressOutcome) => void,
) => Promise<StartedFile>

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/**
 * Applies the presses scoped inboxes write for the Codex chats whose summary names `pid`, in or out of Herdr, and keeps
 * each press's outcome in `outcomes`. After a drain that took a press, `settled` writes the chat's summary with it. The
 * presses folder is read at once, again once its watcher starts and half a second after that, on each change, and
 * every `PRESS_POLL_MS`. Returns how to stop, or null when `env` names no state folder.
 */
export function followLocalPresses(
  env: NodeJS.ProcessEnv,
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
    async id => isSummaryHere(path => readFile(path, 'utf8'), folder, 'codex', id, await pid),
    (id, file) => apply(id, file, record(id)),
    (id, pressId, outcome) => outcomes.add(id, pressId, outcome),
    settled ?? (async () => undefined),
    log,
  )
  const drainAll = async (found: PressFound) => {
    const folders = await readdir(root, { withFileTypes: true }).catch(() => [])
    const ids = folders.filter(entry => entry.isDirectory() && isSessionFile(`${entry.name}.json`)).map(e => e.name)
    const drains = await Promise.allSettled(ids.map(id => drain(localPressFolder(folder, id), id, found)))
    for (const d of drains) if (d.status === 'rejected') log(`Presses not read: ${message(d.reason)}`)
  }

  return followPresses(drainAll, watchedPresses(root, true, true, log), unrefEvery, log)
}
