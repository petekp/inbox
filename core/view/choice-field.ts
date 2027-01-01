import { isChoiceId } from '../domain/choices'
import type { SessionView } from './session-view'
import { isDecidedOpen, withChoiceOpened } from './decided-line'
import { hasWords } from './timing'
import { press } from './ui-controller-reply'
import { chain } from './ui-controller-types'
import type { UiState, UiStep } from './ui-controller-types'

const choiceIn = (view: SessionView, id: string) => view.steps.decided?.choices.find(c => c.id === id)

/**
 * `ui` with the field on a choice closed once the page draws the choice no more, as when the person folds it, so
 * no key types into a field they cannot see. The draft stays, and Change this opens the field with it.
 */
export function withChoiceFieldDrawn(ui: UiState, view: SessionView): UiState {
  if (ui.typing === null || !isChoiceId(ui.typing)) return ui
  const isUnfolded = (id: string) => ui.statusUnfolded.includes(id)
  const line = view.steps.decided
  const choice = choiceIn(view, ui.typing)
  const isDrawn = Boolean(line && choice && isDecidedOpen(line, isUnfolded) && isDecidedOpen(choice, isUnfolded))

  return isDrawn ? ui : { ...ui, typing: null }
}

/** `ui` with choice `id` and the line that counts it left open, for the field the person opens on it. */
export const withChoiceFieldShown = (ui: UiState, id: string): UiState =>
  isChoiceId(id) ? { ...ui, statusUnfolded: withChoiceOpened(ui.statusUnfolded, id) } : ui

/**
 * `step`, which changed the words in row `id`'s field, with the choice's unsent reply taken back once the field holds
 * no words. The choice then leaves the page as one the person never replied to.
 */
export function withEmptiedReplyTakenBack(step: UiStep, view: SessionView, id: string, now: number): UiStep {
  const reply = isChoiceId(id) ? choiceIn(view, id)?.reply : undefined
  const isUnsent = reply?.key?.press.action === 'type-choice' && reply.result !== null
  const draft = step.ui.drafts[id]
  const isEmpty = draft === undefined || !hasWords(draft)

  return isUnsent && isEmpty ? chain(step, ui => press(ui, view, { action: 'undo', id }, 'key', now)) : step
}

const isStatusSeen = (ui: UiState): boolean => ui.tab === 'overview' && ui.isVisible && ui.shownSince !== null

/**
 * `after` with no row selected on the Status when the selected choice left the page before this visit to it. One that
 * leaves during the visit keeps the selection, so `stepsSelected` moves it to the row beside.
 */
export function withLeftChoiceUnselected(before: UiState, after: UiState, view: SessionView): UiState {
  const id = after.statusSelection
  if (id === null || !isChoiceId(id) || choiceIn(view, id) !== undefined) return after
  const isJustBack = before.isOpening || before.opensOnAsks || before.shownSince !== after.shownSince
  const isSameVisit = isStatusSeen(before) && isStatusSeen(after) && !isJustBack

  return isSameVisit ? after : { ...after, statusSelection: null }
}
