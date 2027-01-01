import type { PointAnswers } from './point-answers'

export function isPrRowId(id: string): boolean {
  return id.startsWith('pr:') || id.includes(' ')
}

/** Whether `action`, an action's id, sends the person's own words or answers, which each press has anew. */
export const isReplyAction = (action: string | undefined): boolean => action === 'type' || action === 'answer-points'

export type RowPress =
  | { action: 'answer'; id: string; option: string }
  /** The person's own words. `from` is the suggested goal whose Edit opened the field, on a goal's press alone. */
  | { action: 'type'; id: string; text: string; from?: string }
  /** The answers to a question's points, by point name. */
  | { action: 'answer-points'; id: string; answers: PointAnswers }
  | {
      action:
        | 'explain'
        | 'show-explanation'
        | 'compare'
        | 'done'
        | 'dismiss'
        | 'address'
        | 'issue'
        | 'discuss'
        | 'undo'
        | 'discard'
      id: string
    }
  | { action: 'step'; id: string; step: number; label: string }
  /** Opens the page its host wrote with every option's preview side by side. */
  | { action: 'previews'; id: string }
  /** Opens what shows the point `name` of a question. */
  | { action: 'open-point'; id: string; name: string }
  /** Removes the Status page's goal. `id` is `GOAL_KEYS_ID`. A typed goal is a `type` press on that id. */
  | { action: 'remove-goal'; id: string }
  /** Undo of Remove goal: brings back the goal the person removed. `id` is `GOAL_KEYS_ID`. */
  | { action: 'restore-goal'; id: string }
  /** Starts the suggested goal `text`. `id` is `GOAL_KEYS_ID`, and an `undo` press on that id takes the goal off again. */
  | { action: 'start-goal'; id: string; text: string }
  /**
   * Opens what a met goal made. `id` is `GOAL_RESULT_ID`. `start-result` asks the agent to start its server again and
   * open it, which a host runs in place of `open-result` when nothing answers there.
   */
  | { action: 'open-result' | 'start-result'; id: string }
  /** Resumes a stopped turn from a remote Inbox client. */
  | { action: 'resume'; id: 'session' }

export type PrActionId =
  | 'thread-address'
  | 'thread-draft'
  | 'thread-open'
  | 'thread-discuss'
  | 'pr-conflicts'
  | 'pr-ask-review'
  | 'pr-address-all'
  | 'pr-fix-all'
  | 'pr-merge-order'
  | 'pr-merge-first'
  | 'pr-merge'
  | 'pr-open'
  | 'pr-refresh'
  | 'pr-dismiss'
  | 'pr-rank-again'
  | 'pr-clear-finished'
  | 'check-fix'
  | 'check-rerun'
  | 'log'
