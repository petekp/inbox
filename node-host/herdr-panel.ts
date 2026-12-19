import { stat } from 'node:fs/promises'

import type { Run } from '../core/domain/gh'
import { herdrTarget } from '../core/remote/herdr'
import type { HerdrTarget } from '../core/remote/herdr'
import { herdrPanelOpener } from '../core/remote/herdr-open'
import type { HerdrOpenCalls, HerdrOpened } from '../core/remote/herdr-open'

const openPanel = herdrPanelOpener({ hasOwnInbox: false })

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
 * With `takesFocus` false, the pane that had the keys keeps them.
 */
export function openPanelIn(
  run: Run,
  target: HerdrTarget | null,
  outside: string,
  takesFocus = true,
): Promise<HerdrOpened> {
  if (target?.kind !== 'terminal') return Promise.resolve({ isShown: false, text: outside })

  return openPanel(nodeCalls(run), target, takesFocus)
}

/** `openPanelIn` for the app terminal the host's environment names. */
export const openPanelBeside = (env: NodeJS.ProcessEnv, run: Run, outside: string) =>
  openPanelIn(run, herdrTarget(env), outside)
