import type { HerdrTarget } from '../../core/remote/herdr'
import { PRESS_POLL_MS } from '../../core/remote/herdr-app'
import { answerHerdrAsk, answeringOf, askHerdrAgain, herdrAskOf, isHerdrAskOpen } from '../../core/remote/herdr-ask'
import { homeFolder } from '../../core/domain/local-paths'
import type { HerdrAsk } from '../../core/remote/herdr-ask'
import type { HerdrModResult } from '../../core/remote/herdr-install'
import { messageEndsAt } from '../../core/view/message-ends'
import type { ListInput } from '../../core/view/timing'
import type { Memory } from './host-context'
import { startFiles } from '../../node-host/press-files'
import { bundledHerdrMod } from './host-presses'

/** How omp shows the question before it installs the inbox's Herdr mod, and answers its presses. */
export type OmpHerdrAsk = {
  /** Takes what omp's start did about the mod: a failure to show, or the question to ask. */
  started(result: HerdrModResult | null): void
  stop(): void
  /** Runs a press of Install or Don't install. */
  answer(isYes: boolean): Promise<void>
  /** Takes how to read the person's use of a panel as it opens. The last one to open keeps the answer's result. */
  followInput(listInput: () => ListInput | null): void
  /**
   * For `/inbox herdr`: shows the question again, even after a no, and says so, or says why it cannot. `isShown` says
   * whether the question shows.
   */
  again(): Promise<{ text: string; isShown: boolean }>
}

/**
 * Keeps the question in `memory` and calls `changed` after each change. While it asks, it checks every
 * `PRESS_POLL_MS` whether another session answered it. An answer's result leaves by `messageEndsAt`.
 */
export function ompHerdrAsk(
  target: HerdrTarget | null,
  memory: Pick<Memory, 'herdrAsk' | 'herdrModFailure'>,
  changed: () => void,
): OmpHerdrAsk {
  const appHome = target?.kind === 'terminal' ? (target.appHome ?? null) : null
  let listInput: () => ListInput | null = () => null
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
    changed()
  }
  /** Takes the answer's result off the banner once `messageEndsAt` says so, so no row moves while the person uses the panel. */
  const endAnswer = (ask: HerdrAsk, shownAt: number) => {
    if (memory.herdrAsk !== ask) return
    const now = Date.now()
    const endsAt = messageEndsAt(shownAt, listInput(), now)
    if (endsAt === null) show(null)
    else clear = setTimeout(() => endAnswer(ask, shownAt), endsAt - now).unref()
  }

  return {
    stop: () => {
      generation++
      if (check) clearInterval(check)
      if (clear) clearTimeout(clear)
      check = null
      clear = null
      memory.herdrAsk = null
      listInput = () => null
    },
    started: result => {
      memory.herdrModFailure = result?.is === 'failed' ? result.text : null
      if (result?.is === 'ask' && appHome) show(herdrAskOf(appHome, homeFolder(process.env), null))
      else changed()
    },
    followInput: input => {
      listInput = input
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
      if (answered.ask !== null) endAnswer(answered.ask, Date.now())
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
