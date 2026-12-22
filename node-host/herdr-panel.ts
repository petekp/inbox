import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import type { Run } from '../core/domain/gh'
import { herdrTarget } from '../core/remote/herdr'
import type { HerdrTarget } from '../core/remote/herdr'
import { herdrPanelOpener } from '../core/remote/herdr-open'
import type { HerdrOpenCalls, HerdrOpened } from '../core/remote/herdr-open'
import { tryWithLock } from './lock'

const openPanel = herdrPanelOpener({ hasOwnInbox: false })

/** How long an open waits for another process's open beside the same terminal, which takes at most 14 s. */
const OPEN_LOCK_WAIT_MS = 4000

const OPENING_ELSEWHERE: HerdrOpened = {
  isShown: false,
  mayBeShown: true,
  text: 'Another open of the inbox beside this terminal is still running.',
}

const nodeCalls = (run: Run): HerdrOpenCalls => ({
  run,
  isFile: path =>
    stat(path).then(
      s => s.isFile(),
      () => false,
    ),
})

/**
 * Opens the Herdr look to the right of the app terminal `target` names, or focuses the panel already there, for a host
 * with no inbox of its own, such as agy or the Codex CLI. Outside an app terminal it opens nothing and answers `outside`.
 * With `takesFocus` false, the pane that had the keys keeps them. Opens beside one terminal run one at a time, across
 * processes, since each labels the panel only after its split, so a second open finds the first one's panel. An open
 * that waits too long for another says so, and counts as one that may show the panel.
 */
export function openPanelIn(
  run: Run,
  target: HerdrTarget | null,
  outside: string,
  takesFocus = true,
): Promise<HerdrOpened> {
  if (target?.kind !== 'terminal') return Promise.resolve({ isShown: false, mayBeShown: false, text: outside })
  const open = () => openPanel(nodeCalls(run), target, takesFocus)
  if (target.appHome === null) return open()

  return tryWithLock(join(target.appHome, 'inbox', `open-${target.terminal}`), open, OPEN_LOCK_WAIT_MS).then(
    held => (held.acquired ? held.value : OPENING_ELSEWHERE),
    (e: unknown) => ({
      isShown: false,
      mayBeShown: false,
      text: `Couldn't open the inbox: ${e instanceof Error ? e.message : String(e)}.`,
    }),
  )
}

/** `openPanelIn` for the app terminal the host's environment names. */
export const openPanelBeside = (env: NodeJS.ProcessEnv, run: Run, outside: string) =>
  openPanelIn(run, herdrTarget(env), outside)
