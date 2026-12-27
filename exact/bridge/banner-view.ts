import {
  asksStop,
  bannerOf,
  isResumable,
  resumeOf,
  shownStopOf,
  signInBanner,
  stopBanner,
  tabBarBanners,
} from '../../core/view/banners'
import { HOOKS_TRUST_TEXT, type HooksTrust } from '../../core/view/hooks-trust'
import { TRIMMED_NOTE } from '../../core/view/degraded'
import { deliveryLabel, resumeLabel } from '../../core/view/rows'
import type { BannerView, SignInHost } from '../../core/view/banners'
import { resumePress } from './resume-press'
import type { Session } from '../../types'
import type { ViewIdentity } from './row-view'
import type { AllowedAction } from './row-view'
import type { Result } from '../app.contract'

type Banner = Result<'loadInbox'>['banners'][number]

/**
 * The banners `state` draws. `published` is the session as its host saved it.
 */
export async function projectBanners(
  state: Session,
  published: Session,
  client: SignInHost,
  failure: string | null,
  binding: ViewIdentity,
  actions: readonly string[],
  versions: Map<string, string>,
  allowed: Map<string, AllowedAction>,
  notTakingPresses: BannerView | null = null,
  hooksTrust: HooksTrust | null = null,
  isTrimmed = false,
): Promise<Banner[]> {
  const stop = asksStop(shownStopOf(state))
  const host = [
    ...(hooksTrust ? [bannerOf('hooks-trust', HOOKS_TRUST_TEXT[hooksTrust])] : []),
    ...(stop ? [stopBanner(stop, client)] : []),
    ...(notTakingPresses ? [notTakingPresses] : []),
  ]
  const shown = tabBarBanners(signInBanner(state.stop, client), host, failure, null)
  const banners: Banner[] = shown.map(banner => ({
    id: banner.kind,
    title: banner.lead,
    body: banner.body ?? '',
    tone: banner.tone,
    key: '',
    label: '',
    disabled: true,
  }))
  if (isTrimmed)
    banners.push({
      id: 'trimmed',
      title: TRIMMED_NOTE,
      body: '',
      tone: 'notice',
      key: '',
      label: '',
      disabled: true,
    })
  if (stop && isResumable(stop)) {
    const banner = banners.find(row => row.id === 'stopped')
    if (banner) {
      const resume = resumeOf(stop, state.lastActions, state.presence.turnsStarted, state.sent)
      const resuming = resume.isSent
      if (resume.failure !== null) banner.body += ` ${resume.failure}`
      if (resume.isUnconfirmed) banner.body += ` ${deliveryLabel('unconfirmed', resumeLabel(false))}.`
      const press = await resumePress({ state, published, binding, actions, versions, allowed }, resuming)
      if (press) {
        banner.key = press.key
        banner.label = resumeLabel(resuming)
        banner.disabled = press.disabled
      } else banner.body += ' Resume in the agent’s app.'
    }
  }
  return banners
}
