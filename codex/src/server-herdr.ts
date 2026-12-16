import type { Run } from '../../core/domain/gh'
import { herdrAppHome, herdrTarget } from '../../core/remote/herdr'
import { answerHerdrAsk, herdrAskInApp } from '../../core/remote/herdr-ask'
import { homeFolder } from '../../core/domain/local-paths'
import { startInHerdrApp } from '../../core/remote/herdr-start'
import { startFiles } from '../../node-host/press-files'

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
  const asked = () => (appHome ? herdrAskInApp(startFiles, appHome, homeFolder(env)) : Promise.resolve(null))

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
