import type { Session, SessionStatus } from '../../types'
import { isUnconfirmedSendRunning } from '../domain/last-actions'
import { suggestionsFor } from '../domain/goal-suggestions'
import { START_GOAL_LABEL } from '../domain/press-labels'
import { nameKey } from '../domain/status-limits'
import { SUBJECT_MARKS } from './help'
import { deliveryLabel } from './rows'
import type { StatusPage } from './status-page'
import { GOAL_KEYS_ID, toggleFold } from './status-keys'
import type { StatusKey } from './status-keys'
import { pendingDeliveryAt } from './timing'

/** A goal the Status page offers to start. */
export type SuggestedGoal = {
  id: string
  text: string
  /** What in the session makes it worth doing next, in one line. */
  evidence: string
  steps: string[]
}

/** The headings of the suggestion the page leads with, and of the rest. */
export const SUGGESTED_HEADING = 'Suggested next'
export const OTHER_GOALS_HEADING = 'Or'

/** The mark of a step a suggested goal would take: the one a step not started yet has. */
export const SUGGESTED_STEP_MARK = SUBJECT_MARKS.queued.mark

/** The id of the line that opens an empty goal field, apart from the suggestions' ids. */
export const SOMETHING_ELSE_ID = 'suggest-something-else'

const SUGGESTION_ID = 'suggested-goal:'

/** The id of the suggestion to start the goal `text`. */
export const suggestionId = (text: string): string => `${SUGGESTION_ID}${nameKey(text)}`

export const isSuggestionId = (id: string): boolean => id.startsWith(SUGGESTION_ID)

const SOMETHING_ELSE: StatusKey = {
  press: { action: 'type-goal', text: '' },
  label: 'Something else…',
  hotkey: 's',
  kind: 'view',
  emphasis: 'quiet',
}

export const suggestedGoals = (o: SessionStatus | null, now: number): SuggestedGoal[] =>
  o === null ? [] : suggestionsFor(o, now).map(s => ({ id: suggestionId(s.text), ...s }))

/** What the page draws of its suggestions, the one it leads with first. */
export type SuggestedPart = {
  lead: SuggestedGoal
  /** The lead's buttons, under its steps. */
  keys: StatusKey[]
  /** The rest, one line each. A press on one's `key` makes it the lead. */
  others: { id: string; text: string; key: StatusKey }[]
  /** The last line, whose press opens an empty goal field in its place. */
  somethingElse: StatusKey
}

/**
 * Whether the goal's field opens in the place of Something else…, as it does while the page suggests goals. It opens in
 * the place of the goal's text otherwise.
 */
export const isFieldUnderSuggestions = (page: Pick<StatusPage, 'suggested'>): boolean => page.suggested.length > 0

/** The part the page draws of `suggested`, or null with none. `isUnfolded` names the suggestion the person picked. */
export function suggestedPart(
  suggested: readonly SuggestedGoal[],
  isUnfolded: (id: string) => boolean,
): SuggestedPart | null {
  const lead = suggested.find(s => isUnfolded(s.id)) ?? suggested[0]
  if (lead === undefined) return null

  return {
    lead,
    keys: [
      {
        press: { action: 'start-goal', text: lead.text },
        label: START_GOAL_LABEL,
        hotkey: 's',
        kind: 'handoff',
        emphasis: 'primary',
      },
      { press: { action: 'type-goal', text: lead.text }, label: 'Edit', hotkey: 'e', kind: 'view', emphasis: 'normal' },
    ],
    others: suggested.flatMap(s =>
      s.id === lead.id ? [] : [{ id: s.id, text: s.text, key: toggleFold(s.id, s.text) }],
    ),
    somethingElse: SOMETHING_ELSE,
  }
}

/** `unfolded` after a press on `id`. The page leads with one suggestion, so a press on one lets go of the one before. */
export const withOnePicked = (unfolded: readonly string[], id: string): string[] =>
  isSuggestionId(id) ? unfolded.filter(x => x === id || !isSuggestionId(x)) : [...unfolded]

/**
 * Why the agent has not heard that the person started a goal or took it off: the message failed, waits for them to
 * write, or nothing confirms it. Null once it went out, while it is on its way, and in a later turn.
 */
export function goalUnsentText(
  { lastActions, sent, presence }: Pick<Session, 'lastActions' | 'sent' | 'presence'>,
  now: number,
): string | null {
  const last = lastActions[GOAL_KEYS_ID]
  if (last === undefined || last.turnsStarted !== presence.turnsStarted) return null
  if (last.delivery?.state === 'failed') return `Not sent: ${last.delivery.reason}`
  const pending = pendingDeliveryAt(last, now)
  const isUnconfirmed = pending === 'unconfirmed' && !isUnconfirmedSendRunning(last, sent)

  return isUnconfirmed || pending === 'waiting' ? deliveryLabel(pending, last.text) : null
}
