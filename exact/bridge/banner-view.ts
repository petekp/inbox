import { createHash } from 'node:crypto'
import {
  asksStop,
  bannerOf,
  isResumable,
  resumeOf,
  signInBanner,
  stopBanner,
  tabBarBanners,
} from '../../core/view/banners'
import { HOOKS_TRUST_TEXT, type HooksTrust } from '../../core/view/hooks-trust'
import { TRIMMED_NOTE } from '../../core/view/degraded'
import { deliveryLabel, resumeLabel } from '../../core/view/rows'
import type { BannerView, SignInHost } from '../../core/view/banners'
import { remoteRowDigest } from '../../core/remote/remote-commands'
import type { Session } from '../../types'
import type { ViewIdentity } from './row-view'
import type { AllowedAction } from './row-view'
import type { Result } from '../app.contract'

type Banner = Result<'loadInbox'>['banners'][number]

/**
 * The banners `state` draws. Resume's version hashes `published`, the session as its host saved it, since that host
 * checks the version against its own copy.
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
  const stop = asksStop(state.stop)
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
  if (state.stop && isResumable(state.stop)) {
    const banner = banners.find(row => row.id === 'stopped')
    if (banner) {
      const resume = resumeOf(state.stop, state.lastActions, state.presence.turnsStarted, state.sent)
      const resuming = resume.isSent
      if (resume.failure !== null) banner.body += ` ${resume.failure}`
      if (resume.isUnconfirmed) banner.body += ` ${deliveryLabel('unconfirmed', resumeLabel(false))}.`
      if (actions.includes('resume')) {
        const version = await remoteRowDigest(published, 'session')
        const press = { action: 'resume', id: 'session' } as const
        banner.key = createHash('sha256')
          .update(JSON.stringify([binding, version, press]))
          .digest('hex')
        banner.label = resumeLabel(resuming)
        banner.disabled = resuming || state.presence.isTurnRunning
        versions.set('session', version)
        allowed.set(banner.key, { press, disabled: banner.disabled })
      } else banner.body += ' Resume in the agent’s app.'
    }
  }
  return banners
}
