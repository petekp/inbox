import type { Session } from '../../types'
import type { Precondition } from '../domain/preconditions'
import type { RowPress } from '../domain/presses'
import { resumableStop } from '../view/banners'
import type { PrPress } from '../view/pr-press'
import { isPrAskDismissal, REMOTE_PR_ACTIONS } from './remote-press'

export const LEGACY_REMOTE_ACTIONS: readonly RowPress['action'][] = [
  'type',
  'answer',
  'done',
  'address',
  'undo',
  'dismiss',
  'discuss',
  'explain',
  'issue',
  'discard',
]
export const REMOTE_ACTIONS: readonly (RowPress | PrPress)['action'][] = [
  ...LEGACY_REMOTE_ACTIONS,
  ...REMOTE_PR_ACTIONS,
  'answer-points',
  'compare',
  'step',
  'remove-goal',
  'restore-goal',
  'start-goal',
  'resume',
  'open-result',
]

/** What a host lists beside its remote actions once its Resume also continues past a turn whose process ended. */
const RESUME_LOST_TURN = 'resume-lost-turn'

/** What a host lists beside its remote actions once it takes a reply to a choice the agent made alone. */
export const REPLY_TO_CHOICE = 'reply-to-choice'

/** What a host lists beside its remote actions once it takes Dismiss and Undo on a pull request's row in Asks. */
export const DISMISS_PR_ASK = 'dismiss-pr-ask'

/** What a host lists beside its remote actions once a Cancel can name the press it takes back. */
export const CANCEL_NAMES_PRESS = 'cancel-names-press'

/** The checks of `when` that a host that lists `remoteActions` knows. An older host refuses a press with any other. */
export const checksTaken = (
  remoteActions: readonly string[] = [],
  when: readonly Precondition[],
): readonly Precondition[] =>
  remoteActions.includes(CANCEL_NAMES_PRESS) ? when : when.filter(c => c.kind !== 'held-press')

/** Whether a host that lists `remoteActions` takes `press` from another app. */
export const takesPress = (remoteActions: readonly string[], press: RowPress | PrPress): boolean =>
  remoteActions.includes(press.action) && (!isPrAskDismissal(press) || remoteActions.includes(DISMISS_PR_ASK))

/** Whether a host that lists `remoteActions` takes a reply to a choice the agent made alone. */
export const takesChoiceReply = (remoteActions: readonly string[] = []): boolean =>
  remoteActions.includes(REPLY_TO_CHOICE)

/** Whether a host that lists `remoteActions` takes PR press `action`, or Cancel of a message held on a PR. */
export const takesPrPress = (remoteActions: readonly string[] = [], action: PrPress['action'] | 'undo'): boolean =>
  remoteActions.includes(action)

/** The remote actions of a host whose Resume continues past an API error and past a turn whose process ended. */
export const RESUMING_REMOTE_ACTIONS: readonly string[] = [
  ...REMOTE_ACTIONS,
  RESUME_LOST_TURN,
  REPLY_TO_CHOICE,
  DISMISS_PR_ASK,
  CANCEL_NAMES_PRESS,
]

/** Whether a host that lists `remoteActions` takes Resume for what stopped `s`. A lost turn needs a newer host. */
export function takesRemoteResume(
  s: Pick<Session, 'stop' | 'presence'>,
  remoteActions: readonly string[] = [],
): boolean {
  return resumableStop(s) !== null && remoteActions.includes(s.stop === null ? RESUME_LOST_TURN : 'resume')
}
