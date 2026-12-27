import type { HerdrTarget } from '../../core/remote/herdr'
import { PRESS_POLL_MS } from '../../core/remote/herdr-app'
import { answerHerdrAsk, answeringOf, askHerdrAgain, herdrAskOf, isHerdrAskOpen } from '../../core/remote/herdr-ask'
import { homeFolder } from '../../core/domain/local-paths'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import type { HerdrModResult } from '../../core/remote/herdr-install'
import { SETTLED_MS } from '../../core/view/timing'
import type { Memory } from './host-context'
import { startFiles } from '../../node-host/press-files'
import { bundledHerdrMod } from './host-presses'

/** How omp shows the question before it installs the inbox's Herdr mod, and answers its presses. */
export type OmpHerdrAsk = {
  /** Takes what omp's start did about the mod: a failure to show, or the question to ask. */
  started(result: HerdrModResult | null): void
  stop(): void
  answer(isYes: boolean): Promise<void>
  /**
   * For `/inbox herdr`: shows the question again, even after a no, and says so, or says why it cannot. `isShown` says
   * whether the question shows.
   */
  again(): Promise<{ text: string; isShown: boolean }>
}

/**
 * Keeps the question in `memory` and calls `changed` after each change. While it asks, it checks every
 * `PRESS_POLL_MS` whether another session answered it, and an answer's result leaves after `SETTLED_MS`.
 */
export function ompHerdrAsk(
  target: HerdrTarget | null,
  memory: Pick<Memory, 'herdrAsk' | 'herdrModFailure'>,
  changed: () => void,
): OmpHerdrAsk {
  const appHome = target?.kind === 'terminal' ? (target.appHome ?? null) : null
  let generation = 0
  let check: ReturnType<typeof setInterval> | null = null
  let clear: ReturnType<typeof setTimeout> | null = null
  const show = (ask: HerdrAsk | null) => {
    memory.herdrAsk = ask
    if (check) clearInterval(check)
    if (clear) clearTimeout(clear)
    check = null
    clear = null
    const isShown = () => memory.herdrAsk === ask
    if (ask?.is === 'asking') {
      check = setInterval(() => {
        void isHerdrAskOpen(startFiles, ask).then(isOpen => !isOpen && isShown() && show(null))
      }, PRESS_POLL_MS)
      check.unref()
    }
    if (ask?.is === 'answered') clear = setTimeout(() => isShown() && show(null), SETTLED_MS).unref()
    changed()
  }

  return {
    stop: () => {
      generation++
      if (check) clearInterval(check)
      if (clear) clearTimeout(clear)
      check = null
      clear = null
      memory.herdrAsk = null
    },
    started: result => {
      memory.herdrModFailure = result?.is === 'failed' ? result.text : null
      if (result?.is === 'ask' && appHome) show(herdrAskOf(appHome, homeFolder(process.env), null))
      else changed()
    },
    answer: async isYes => {
      const mine = generation
      const ask = memory.herdrAsk
      if (ask?.is !== 'asking') return
      show(answeringOf(ask, isYes))
      const answered = await answerHerdrAsk(startFiles, ask, bundledHerdrMod(), isYes, Date.now(), 'Run /inbox herdr')
      if (mine !== generation) return
      memory.herdrModFailure = answered.failure
      show(answered.ask)
    },
    again: async () => {
      const mine = generation
      const ask = await askHerdrAgain(startFiles, appHome, homeFolder(process.env))
      if (mine !== generation) return { text: '', isShown: false }
      if (typeof ask === 'string') return { text: ask, isShown: false }
      show(ask)

      return { text: 'Showing the question about the inbox mod for Herdr in the inbox.', isShown: true }
    },
  }
}
