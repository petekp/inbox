import { answeringOf, HERDR_ASK_BUTTONS, herdrAskBanner } from '../../core/remote/herdr-ask'
import { PRESS_TIMEOUT_MS } from '../../core/view/session-view'
import { messageEndsAt } from '../../core/view/message-ends'
import type { HerdrAsk, OpenHerdrAsk } from '../../core/remote/herdr-ask'
import type { BannerView } from '../../core/view/banners'
import type { TabView as View } from './core'
import { callTool, later } from './tab-host'
import { read } from './tab-ui'
import { tabState } from './tab-state'
import { Banner } from './tab-parts'

async function answerHerdrAsk(ask: OpenHerdrAsk, isYes: boolean) {
  tabState.herdrAsk = answeringOf(ask, isYes)
  tabState.herdrFailure = null
  tabState.draw()
  const r = await callTool<{ ask: HerdrAsk | null; failure: string | null }>(
    'inbox_press',
    {
      press: { action: 'herdr-ask', isYes },
    },
    PRESS_TIMEOUT_MS,
  ).catch((err: unknown) => ({ ask: null, failure: err instanceof Error ? err.message : String(err) }))
  if (tabState.isDisposed) return
  tabState.herdrAsk = r.ask
  tabState.herdrFailure = r.failure
  tabState.draw()
  void read()
  if (r.ask !== null) endAnswer(r.ask, Date.now())
}

/** Takes the answer's result off the banner once `messageEndsAt` says so, so no row moves while the person uses the page. */
function endAnswer(ask: HerdrAsk, shownAt: number) {
  if (tabState.isDisposed || tabState.herdrAsk !== ask) return
  const now = Date.now()
  const endsAt = messageEndsAt(shownAt, tabState.ui.listInput, now)
  if (endsAt !== null) {
    later(() => endAnswer(ask, shownAt), endsAt - now)
    return
  }
  tabState.herdrAsk = null
  tabState.draw()
}

/** Presses Install or Don't install when `key` is its hotkey and the question asks. Whether it pressed one. */
export function pressHerdrAskKey(v: View, key: string): boolean {
  const ask = tabState.herdrAsk ?? v.herdrAsk ?? null
  const button = HERDR_ASK_BUTTONS.find(a => a.hotkey === key)
  if (ask?.is !== 'asking' || !button) return false
  void answerHerdrAsk(ask, button.isYes)

  return true
}

/** The question before the tab installs the inbox's Herdr mod, as a banner among the host's own, or null while none shows. */
export function herdrAskBannerOf(v: View): BannerView | null {
  return herdrAskBanner(tabState.herdrAsk ?? v.herdrAsk ?? null)
}

/** The question's banner, with Install and Don't install while it asks. */
export function HerdrAskBanner({ v, banner }: { v: View; banner: BannerView }) {
  const ask = tabState.herdrAsk ?? v.herdrAsk ?? null
  const asked = ask?.is === 'asking' ? ask : null

  return (
    <Banner
      banner={banner}
      keys={
        asked
          ? HERDR_ASK_BUTTONS.map(a => ({
              label: a.label,
              emphasis: a.isYes ? 'primary' : 'normal',
              run: () => void answerHerdrAsk(asked, a.isYes),
            }))
          : []
      }
    />
  )
}
