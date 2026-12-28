import type { LastAction, Session, Stop } from '../../types'
import type { ClientId } from '../domain/client-features'
import { lostTurn } from '../domain/presence'
import { capitalized } from '../domain/press-labels'
import { ago, drawableText } from '../domain/text'
import type { BannerTone } from './tones'

/** The message Resume sends after an API error or a lost process stopped a turn. */
export const RESUME_TEXT = 'Continue'

/** A turn that stopped because its agent's process ended, which no host reports as a stop. */
type CutOffStop = { kind: 'cut-off'; at: number }

/** What the looks draw as a session's stop: the one its host reported, or a turn cut off. */
export type ShownStop = Stop | CutOffStop

export function shownStopOf(s: Pick<Session, 'stop' | 'presence'>): ShownStop | null {
  if (s.stop !== null) return s.stop
  const lost = lostTurn(s.presence)

  return lost && { kind: 'cut-off', at: lost.at }
}

/** True when Resume can continue past the stop. */
export function isResumable(stop: ShownStop): boolean {
  return stop.kind === 'api-error' || stop.kind === 'cut-off'
}

/** When the work stopped that Resume can continue: at an API error, or with a turn whose process ended. Null otherwise. */
export function resumableStop(s: Pick<Session, 'stop' | 'presence'>): { at: number } | null {
  const stop = shownStopOf(s)

  return stop !== null && isResumable(stop) ? { at: stop.at } : null
}

/**
 * The Resume pressed for `stop`, from the session's saved press, which every look reads. `pressedAt` is when it was
 * pressed, or null when no press holds for the stop. `isSent` is true while its message may still arrive: it has not
 * failed, and its host has not given up waiting to see it arrive. A host whose delivery is not held until the run saves
 * the press as unconfirmed while it sends, so an attempt in `sent` still under way counts as sent. `isUnconfirmed` is
 * true once its host gave up waiting to see it arrive. `failure` is why it was not sent. A turn that started since the
 * press means the press no longer holds, so Resume shows again if the session stops again.
 */
export function resumeOf(
  stop: Pick<Stop, 'at'> | null,
  lastActions: Record<string, LastAction>,
  turnsStarted: number,
  sent: Session['sent'] = [],
): { pressedAt: number | null; isSent: boolean; isUnconfirmed: boolean; failure: string | null } {
  const last = lastActions.session
  const isForStop =
    stop !== null &&
    last !== undefined &&
    last.action === 'resume' &&
    last.at >= stop.at &&
    last.turnsStarted === turnsStarted
  const delivery = isForStop ? last.delivery : undefined
  const isSending =
    delivery?.state === 'unconfirmed' &&
    delivery.id !== undefined &&
    sent.some(x => x.deliveryId === delivery.id && x.phase === 'attempting')

  return {
    pressedAt: isForStop ? last.at : null,
    isSent: isForStop && delivery?.state !== 'failed' && (delivery?.state !== 'unconfirmed' || isSending),
    isUnconfirmed: delivery?.state === 'unconfirmed' && !isSending,
    failure: delivery?.state === 'failed' ? delivery.reason : null,
  }
}

/** A Resume press as the session saved it, from `resumeOf`. */
export type Resumed = ReturnType<typeof resumeOf>

/** Whether Resume was pressed for the work's stop and its message may still arrive, as `resumeOf` says. */
export function isResumeRequested(s: Pick<Session, 'stop' | 'lastActions' | 'presence' | 'sent'>): boolean {
  return resumeOf(resumableStop(s), s.lastActions, s.presence.turnsStarted, s.sent).isSent
}

export function stopText(stop: ShownStop): string {
  switch (stop.kind) {
    case 'cut-off':
      return 'the agent closed before it finished'
    case 'sign-in':
      return 'not signed in'
    case 'billing':
      return 'billing problem'
    case 'usage-limit':
      return 'usage limit reached'
    default:
      return stop.apiError?.cause === 'rate-limit'
        ? 'the API is limiting requests'
        : stop.apiError?.cause === 'overloaded'
          ? 'the API is overloaded'
          : `API error (${drawableText(stop.apiError?.text ?? 'unknown')})`
  }
}

/** How the person signs in to the agent of `client`. Claude Code and omp both take `/login` in the chat. */
const SIGN_IN_STEP: Record<ClientId, string> = {
  'claude-code': 'Run /login',
  codex: 'Sign in to Codex',
  omp: 'Run /login',
  antigravity: 'Sign in to agy',
}

/**
 * The host whose agent the person signs in to: a host this build knows, or the agent's name from a session a newer
 * host published, which a Herdr look older than that host reads.
 */
export type SignInHost = ClientId | { agent: string }

function signInStep(client: SignInHost): string {
  if (typeof client === 'string') return SIGN_IN_STEP[client]
  const agent = drawableText(client.agent).trim()

  return agent ? `Sign in to ${agent}` : 'Sign in'
}

export function stopFix(stop: ShownStop, client: SignInHost): string {
  switch (stop.kind) {
    case 'sign-in':
      return `${signInStep(client)}, then send a message.`
    case 'billing':
      return 'Check billing in the Claude console, then resume.'
    case 'usage-limit':
      return stop.resets ? `Resume after ${stop.resets}.` : 'Resume when the limit resets.'
    default:
      return 'Send a message to resume.'
  }
}

/**
 * A banner's subject. A look draws a button on the banners that have one: Try again, Resume, Hide demo, Reload, Copy
 * command and Go to session.
 */
export type BannerKind =
  | 'demo'
  | 'update-failed'
  | 'tools-refused'
  | 'read-failed'
  | 'stopped'
  | 'signed-out'
  | 'gh-missing'
  | 'gh-signed-out'
  | 'gh-limited'
  | 'gh-failed'
  | 'press-note'
  | 'press-failed'
  | 'hooks-trust'
  | 'server-gone'
  | 'server-load-failed'
  | 'server-restart-needed'
  | 'server-builds-differ'
  | 'tab-update-failed'
  | 'herdr-mod-failed'
  | 'herdr-mod-ask'
  | 'not-taking-presses'

/**
 * Error: an action failed, the turn stopped, or the inbox cannot do its job until something changes. Warning: part of
 * the inbox is missing or out of date, and it still works. Notice: a fact. Ask: a question the banner's own buttons
 * answer.
 */
const BANNER_TONES: Record<BannerKind, BannerTone> = {
  demo: 'notice',
  'update-failed': 'warning',
  'tools-refused': 'error',
  'read-failed': 'error',
  stopped: 'error',
  'signed-out': 'error',
  'gh-missing': 'warning',
  'gh-signed-out': 'warning',
  'gh-limited': 'warning',
  'gh-failed': 'warning',
  'press-note': 'notice',
  'press-failed': 'error',
  'hooks-trust': 'error',
  'server-gone': 'error',
  'server-load-failed': 'error',
  'server-restart-needed': 'warning',
  'server-builds-differ': 'warning',
  'tab-update-failed': 'warning',
  'herdr-mod-failed': 'warning',
  'herdr-mod-ask': 'ask',
  'not-taking-presses': 'warning',
}

/** A message about the inbox's own state, or the turn's stop. Each look draws it as a tinted box, the lead in bold. */
export type BannerView = { kind: BannerKind; tone: BannerTone; lead: string; body: string | null }

/** The banner for `text`. Its first sentence is the lead, and the rest is the body. */
export function bannerOf(kind: BannerKind, hostText: string): BannerView {
  const text = drawableText(hostText)
  const end = text.indexOf('. ')
  const lead = end < 0 ? text : text.slice(0, end + 1)
  const body = end < 0 ? null : text.slice(end + 2)

  return { kind, tone: BANNER_TONES[kind], lead, body }
}

/**
 * The stop's banner. Its lead is "Stopped", and its body why, with the fix when the look offers no Resume: the stop is
 * not one Resume continues past, or the look cannot send Resume to its host.
 */
export function stopBanner(stop: ShownStop, client: SignInHost, canResume = isResumable(stop)): BannerView {
  const why = `${capitalized(stopText(stop))}.`

  return {
    kind: 'stopped',
    tone: BANNER_TONES.stopped,
    lead: 'Stopped',
    body: canResume ? why : `${why} ${stopFix(stop, client)}`,
  }
}

/**
 * The stop the Asks tab draws above its rows. A sign-in stop draws under the tab bar instead, as `signInBanner`, since
 * it also stops the inbox's own updates.
 */
export function asksStop(stop: ShownStop | null): ShownStop | null {
  return stop?.kind === 'sign-in' ? null : stop
}

const SIGN_IN_LEAD = 'Not signed in.'

/** The banner under the tab bar while the session is not signed in, on every tab, or null. */
export function signInBanner(stop: ShownStop | null, client: SignInHost): BannerView | null {
  if (stop?.kind !== 'sign-in') return null

  return { kind: 'signed-out', tone: BANNER_TONES['signed-out'], lead: SIGN_IN_LEAD, body: stopFix(stop, client) }
}

/**
 * The band's line for a stop: the lead a look colors as an error, why, and the fix when the look offers no Resume. A
 * sign-in reads as the state it is, the same words as its banner.
 */
export function bandStopLine(
  stop: ShownStop,
  client: SignInHost,
  now: number,
  canResume = isResumable(stop),
): { lead: string; why: string; fix: string } {
  const fix = canResume ? '' : stopFix(stop, client)
  if (stop.kind === 'sign-in') return { lead: SIGN_IN_LEAD, why: '', fix }

  return { lead: `Stopped ${ago(now - stop.at)}:`, why: `${stopText(stop)}.`, fix }
}

/**
 * The banners under the tab bar, in the order every look draws them: the sign-in the session needs, the host's own,
 * then a failed update, then the result of a press whose row the tab no longer shows.
 */
export function tabBarBanners(
  signIn: BannerView | null,
  host: BannerView[],
  statusError: string | null,
  pressNote: { text: string; isError: boolean } | null,
): BannerView[] {
  return [
    ...(signIn ? [signIn] : []),
    ...host,
    ...(statusError ? [bannerOf('update-failed', statusError)] : []),
    ...(pressNote ? [bannerOf(pressNote.isError ? 'press-failed' : 'press-note', pressNote.text)] : []),
  ]
}

export const DEMO_NOTICE = 'Sample entries. Buttons here send nothing.'
export const READING_TEXT = 'Reading the inbox…'

/**
 * A checkout that follows the `next` branch can hold this file in each folder a host installs or loads: the repo root,
 * `codex/plugin` and `omp`. Git ignores it, and the Codex and omp installs copy it.
 */
export const NEXT_BUILD_MARK = '.next-build'

export function versionLabel(version: string, isNextBuild: boolean): string {
  return isNextBuild ? `v${version} · next` : `v${version}`
}

/** What the band and an empty Asks tab read when nothing waits on the person. */
export const NOTHING_NEEDED_TEXT = 'Nothing needed'

/** What the band, the Herdr line and an empty tab read in place of "Nothing needed" while rows may be missing. */
export const MAYBE_STALE_TEXT = 'May be out of date'
