import type { Session } from '../../types'
import type { RowPress } from '../domain/presses'
import { resumableStop } from '../view/banners'
import type { PrPress } from '../view/pr-press'
import { REMOTE_PR_ACTIONS } from './remote-press'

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
  'compare',
  'step',
  'remove-goal',
  'restore-goal',
  'resume',
]

/** What a host lists beside its remote actions once its Resume also continues past a turn whose process ended. */
const RESUME_LOST_TURN = 'resume-lost-turn'

/** What a host lists beside its remote actions once it takes a reply to a choice the agent made alone. */
export const REPLY_TO_CHOICE = 'reply-to-choice'

/** Whether a host that lists `remoteActions` takes a reply to a choice the agent made alone. */
export const takesChoiceReply = (remoteActions: readonly string[] = []): boolean =>
  remoteActions.includes(REPLY_TO_CHOICE)

/** Whether a host that lists `remoteActions` takes Ask again on a PR that waits for a review. */
export const takesReviewAsk = (remoteActions: readonly string[] = []): boolean =>
  remoteActions.includes('pr-ask-review' satisfies PrPress['action'])

/** The remote actions of a host whose Resume continues past an API error and past a turn whose process ended. */
export const RESUMING_REMOTE_ACTIONS: readonly string[] = [...REMOTE_ACTIONS, RESUME_LOST_TURN, REPLY_TO_CHOICE]

/** Whether a host that lists `remoteActions` takes Resume for what stopped `s`. A lost turn needs a newer host. */
export function takesRemoteResume(
  s: Pick<Session, 'stop' | 'presence'>,
  remoteActions: readonly string[] = [],
): boolean {
  return resumableStop(s) !== null && remoteActions.includes(s.stop === null ? RESUME_LOST_TURN : 'resume')
}
