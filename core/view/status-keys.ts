import type { PressKind, Tab, UiState } from '../../types'
import { isChoiceId } from '../domain/choices'
import type { GoalEdit } from './goal-bar'
import { UNDO_KEY } from './help'
import type { PrLinePress } from './pr-line'
import type { ActionEmphasis } from './rows'
import type { StatusPage, StatusRow } from './status-page'
import type { StatusAskRow } from './status-page-parts'

/**
 * A press on the Status page. `show-row` opens the row's tab with that row selected. `type-goal` opens Reply's field for the
 * goal, prefilled with `text`, and `type-choice` opens it for a choice the agent made alone. `remove-goal` removes the goal, and `restore-goal` is its Undo. `start-goal` starts
 * the suggested goal `text`. `open-result` opens what a met goal made. `toggle-fold` opens a work fold, or shuts it again, in the look that drew it, and leads the
 * page with another suggested goal. `undo` takes off the goal a person started, or is Cancel, which takes back a reply to
 * a choice while its host still holds it.
 * A `PrLinePress` is a PR's own press, and all but `pr-open` and `check-rerun` send the agent a message.
 */
type StatusPress =
  | { action: 'show-row'; tab: Tab; id: string }
  | { action: 'type-goal'; text: string }
  | { action: 'type-choice'; id: string }
  | { action: 'undo'; id: string }
  | { action: 'remove-goal' }
  | { action: 'restore-goal' }
  | { action: 'start-goal'; text: string }
  | { action: 'open-result' }
  | { action: 'toggle-fold'; foldId: string }
  | PrLinePress

/**
 * `isOut` is set while the key's own press is out. `outLabel` is what it reads then, for a look that draws a press out
 * before its host has recorded it.
 */
export type StatusKey = {
  press: StatusPress
  label: string
  outLabel?: string
  hotkey: string
  kind: PressKind
  emphasis: ActionEmphasis
  isOut?: true
}
/** Whether `press` is a PR's own, which a look sends as it sends the PRs tab's. */
export const isPrLinePress = (press: { action: string }): press is PrLinePress => 'ref' in press

/** What on the Status page has buttons: the goal or a row. Its id is the selection's. */
export type StatusKeyTarget = { id: string; keys: StatusKey[] }

/** What the goal's buttons depend on. */
export type GoalKeysPage = Pick<StatusPage, 'goal' | 'canRestoreGoal' | 'isEmpty' | 'suggested' | 'canUndoStart'>

/** The id of the goal's buttons, apart from row ids. */
export const GOAL_KEYS_ID = 'goal'

export function goalEditOf(ui: Pick<UiState, 'typing' | 'pressesOut'>): GoalEdit {
  if (ui.typing === GOAL_KEYS_ID) return 'typing'
  const isGoalOut = Object.values(ui.pressesOut).some(p => p.isReply && p.rowId === GOAL_KEYS_ID)

  return isGoalOut ? 'saving' : null
}

/** The View button's label, by the kind of ask it opens. */
const VIEW_ASK_LABELS: Record<StatusAskRow['ask']['kind'], string> = {
  question: 'View question',
  task: 'View task',
  other: 'View',
}

const viewRow = (tab: Tab, id: string, label: string): StatusKey => ({
  press: { action: 'show-row', tab, id },
  label,
  hotkey: 'v',
  kind: 'view',
  emphasis: 'normal',
})

/**
 * A Status row's own buttons, in the order every look draws them, apart from those of its PRs, which `prLineKeys` gives. A row with none takes no press. A work
 * fold's one key is the fold itself, which each look draws as its fold line rather than as a button.
 */
export function statusKeyPlan(row: StatusRow): StatusKey[] {
  if (row.kind === 'work-fold') return [toggleFold(row.id, row.text)]

  if (row.kind === 'ask') return [viewRow('needsYou', row.ask.id, VIEW_ASK_LABELS[row.ask.kind])]

  if (row.kind !== 'link' || row.viewLabel === null) return []

  return [viewRow(row.to.tab, row.to.id, row.viewLabel)]
}

/** A fold's one key, which each look draws as the fold's line rather than as a button. */
export const toggleFold = (foldId: string, label: string): StatusKey => ({
  press: { action: 'toggle-fold', foldId },
  label,
  hotkey: 'f',
  kind: 'view',
  emphasis: 'quiet',
})

const REMOVE_GOAL: StatusKey = {
  press: { action: 'remove-goal' },
  label: 'Remove',
  hotkey: 'r',
  kind: 'mark',
  emphasis: 'quiet',
}

const RESTORE_GOAL: StatusKey = {
  press: { action: 'restore-goal' },
  label: 'Undo',
  hotkey: UNDO_KEY,
  kind: 'mark',
  emphasis: 'normal',
}

const UNDO_START: StatusKey = { ...RESTORE_GOAL, press: { action: 'undo', id: GOAL_KEYS_ID }, kind: 'handoff' }

/** Set a goal: opens an empty goal field. */
const setAGoal = (emphasis: StatusKey['emphasis']): StatusKey => ({
  press: { action: 'type-goal', text: '' },
  label: 'Set a goal',
  hotkey: 's',
  kind: 'view',
  emphasis,
})

/**
 * The goal's buttons, drawn on the goal's heading row, or under the empty page's text: Set a goal before a goal is
 * set, after Undo while a removed goal can come back, then Edit while one is set, or Set a goal once it is met, then
 * Remove. On the empty page Set a goal is primary, since it is the page's one action. Elsewhere Set a goal with no
 * goal, Edit and Remove are quiet, since a missing goal holds up no work and a set one needs no change. Set a goal is
 * left out while the page suggests goals, whose last line sets another. Undo stands in for Remove while it can take off
 * the suggestion the person started. Set a goal goes quiet under a met goal that offers something to open.
 */
export function goalKeyPlan(page: GoalKeysPage): StatusKey[] {
  const g = page.goal
  const isSuggesting = page.suggested.length > 0
  if (g === null) {
    const undo = page.canRestoreGoal ? [RESTORE_GOAL] : []

    return isSuggesting ? undo : [...undo, setAGoal(page.isEmpty ? 'primary' : 'quiet')]
  }
  if (g.isMet) return isSuggesting ? [REMOVE_GOAL] : [setAGoal(g.result ? 'quiet' : 'normal'), REMOVE_GOAL]

  return [
    { press: { action: 'type-goal', text: g.text }, label: 'Edit', hotkey: 'e', kind: 'view', emphasis: 'quiet' },
    page.canUndoStart ? UNDO_START : REMOVE_GOAL,
  ]
}

/** Whether `id`'s text field is on the Status page: the goal's, or a choice's. */
export const isStatusField = (id: string): boolean => id === GOAL_KEYS_ID || isChoiceId(id)

/** The goal's text field's placeholder. */
export const GOAL_FIELD = { placeholder: 'What should be true when this is done?' } as const

/** The label of the goal field's submit button: Set for a new goal, while none runs, and Save for an edit of the goal. */
export const goalSubmitLabel = (page: StatusPage): string => (page.goal === null || page.goal.isMet ? 'Set' : 'Save')
