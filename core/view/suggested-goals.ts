import type { Draft, Session, SessionStatus } from '../../types'
import { isUnconfirmedSendRunning } from '../domain/last-actions'
import { suggestionsFor } from '../domain/goal-suggestions'
import { START_GOAL_LABEL } from '../domain/press-labels'
import type { RowPress } from '../domain/presses'
import { nameKey } from '../domain/status-limits'
import { SUBJECT_MARKS } from './help'
import type { PrPress } from './pr-press'
import { deliveryLabel } from './rows'
import type { StatusPage } from './status-page'
import { GOAL_KEYS_ID, toggleFold } from './status-keys'
import type { StatusKey } from './status-keys'
import { pendingDeliveryAt } from './timing'
import type { UiState } from './ui-controller-types'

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

/** Where the goal's field is open while the page suggests goals: in the place of the lead's name, or of Something else…. */
export type GoalFieldPlace = 'lead' | 'something-else'

/** What the page draws of its suggestions, the one it leads with first. */
export type SuggestedPart = {
  lead: SuggestedGoal
  /** Where the goal's field is open, or null while it is shut. */
  fieldAt: GoalFieldPlace | null
  /** The lead's buttons, under its steps. None while the field has its name's place. */
  keys: StatusKey[]
  /** The rest, one line each. A press on one's `key` makes it the lead. */
  others: { id: string; text: string; key: StatusKey }[]
  /** The last line, whose press opens an empty goal field in its place. */
  somethingElse: StatusKey
}

/** Whether the goal's field opens among the suggestions. It opens in the place of the goal's text otherwise. */
export const isFieldInSuggestions = (page: Pick<StatusPage, 'suggested'>): boolean => page.suggested.length > 0

/** The buttons that start or edit the suggested goal `text`. */
export const suggestionKeys = (text: string): StatusKey[] => [
  {
    press: { action: 'start-goal', text },
    label: START_GOAL_LABEL,
    hotkey: 's',
    kind: 'handoff',
    emphasis: 'primary',
  },
  { press: { action: 'type-goal', text }, label: 'Edit', hotkey: 'e', kind: 'view', emphasis: 'normal' },
]

/** The first words of the open goal field, or null while it is shut. */
export const openGoalDraft = ({ typing, drafts }: Pick<UiState, 'typing' | 'drafts'>): Pick<Draft, 'seed'> | null =>
  typing === GOAL_KEYS_ID ? (drafts[GOAL_KEYS_ID] ?? {}) : null

/** Press `p` with the suggestion its goal field opened with, whose steps the goal then takes. Any other press is as it was. */
export function withEditedSuggestion<P extends RowPress | PrPress>(
  p: P,
  { drafts }: Pick<UiState, 'drafts'>,
  { suggested }: Pick<StatusPage, 'suggested'>,
): P {
  const from = drafts[GOAL_KEYS_ID]?.seed
  const isGoalTyped = p.action === 'type' && p.id === GOAL_KEYS_ID
  const isSuggestion = suggested.some(s => s.text === from)

  return isGoalTyped && isSuggestion ? { ...p, from } : p
}

/**
 * The part the page draws of `suggested`, or null with none. `isUnfolded` names the suggestion the person picked, and
 * `goalDraft` is the draft of the open goal field. A field whose first words are the lead's own takes the lead's place,
 * and keeps it when a new answer rewords or drops that suggestion.
 */
export function suggestedPart(
  { suggested, goal }: { suggested: readonly SuggestedGoal[]; goal: StatusPage['goal'] },
  isUnfolded: (id: string) => boolean,
  goalDraft: Pick<Draft, 'seed'> | null,
): SuggestedPart | null {
  const lead = suggested.find(s => isUnfolded(s.id)) ?? suggested[0]
  if (lead === undefined) return null
  const seed = goalDraft?.seed ?? ''
  const editedId = seed === '' || seed === goal?.text ? null : suggestionId(seed)
  const isSuggestionGone = editedId !== null && !isUnfolded(lead.id) && suggested.every(s => s.id !== editedId)
  const openAt = editedId === lead.id || isSuggestionGone ? 'lead' : 'something-else'
  const fieldAt = goalDraft === null ? null : openAt

  return {
    lead,
    fieldAt,
    keys: fieldAt === 'lead' ? [] : suggestionKeys(lead.text),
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
