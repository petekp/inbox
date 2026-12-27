import type { PressKind, Tab, UiState } from '../../types'
import type { GoalEdit } from './goal-bar'
import { UNDO_KEY } from './help'
import type { ActionEmphasis } from './rows'
import { isParentCollapsed, milestoneRows, shownMilestones, unfoldedRows } from './status-folds'
import type { IsCollapsed } from './status-folds'
import type { StatusPage, StatusRow } from './status-page'
import type { StatusAskRow } from './status-page-parts'

/**
 * A press on the Status page. `show-row` opens the row's tab with that row selected. `type-goal` opens Reply's field for the
 * goal, prefilled with `text`. `remove-goal` removes the goal, and `restore-goal` is its Undo. `toggle-fold` opens
 * a work fold, or shuts it again, in the look that drew it.
 * `toggle-collapse` folds a subject or milestone by its name, or opens it, and the session saves it as a collapse. None
 * sends a message.
 */
type StatusPress =
  | { action: 'show-row'; tab: Tab; id: string }
  | { action: 'type-goal'; text: string }
  | { action: 'remove-goal' }
  | { action: 'restore-goal' }
  | { action: 'toggle-fold'; foldId: string }
  | { action: 'toggle-collapse'; id: string }

export type StatusKey = { press: StatusPress; label: string; hotkey: string; kind: PressKind; emphasis: ActionEmphasis }

/** What on the Status page has buttons: the goal, a milestone or a row. Its id is the selection's. */
export type StatusKeyTarget = { id: string; keys: StatusKey[] }

/** The id of the goal's buttons, apart from row and milestone ids. */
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
 * A Status row's buttons, in the order every look draws them. A row with none takes no press. A work
 * fold's one key is the fold itself, which each look draws as its fold line rather than as a button.
 */
export function statusKeyPlan(row: StatusRow): StatusKey[] {
  if (row.kind === 'work-fold') return [toggleFold(row.id, row.text)]

  if (row.kind === 'ask') return [viewRow('needsYou', row.ask.id, VIEW_ASK_LABELS[row.ask.kind])]

  return row.kind === 'link' && row.viewLabel !== null ? [viewRow(row.to.tab, row.to.id, row.viewLabel)] : []
}

const toggleFold = (foldId: string, label: string): StatusKey => ({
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
 * goal, Edit and Remove are quiet, since a missing goal holds up no work and a set one needs no change.
 */
export function goalKeyPlan(page: StatusPage): StatusKey[] {
  const g = page.goal
  if (g === null) return [...(page.canRestoreGoal ? [RESTORE_GOAL] : []), setAGoal(page.isEmpty ? 'primary' : 'quiet')]
  if (g.isMet) return [setAGoal('normal'), REMOVE_GOAL]

  return [
    { press: { action: 'type-goal', text: g.text }, label: 'Edit', hotkey: 'e', kind: 'view', emphasis: 'quiet' },
    REMOVE_GOAL,
  ]
}

/**
 * A parent's fold, which each look draws as the parent's name line rather than as a button: "Fold" while its rows
 * show, "Unfold" while the person has it folded. A parent with nothing under it has none.
 */
function parentFoldKeys(p: { id: string; foldCount: number }, isCollapsed: IsCollapsed): StatusKey[] {
  if (p.foldCount === 0) return []

  return [
    {
      press: { action: 'toggle-collapse', id: p.id },
      label: isParentCollapsed(p, isCollapsed) ? 'Unfold' : 'Fold',
      hotkey: 'f',
      kind: 'view',
      emphasis: 'quiet',
    },
  ]
}

const rowTarget =
  (isCollapsed: IsCollapsed) =>
  (r: StatusRow): StatusKeyTarget => ({
    id: r.id,
    keys: [...statusKeyPlan(r), ...(r.kind === 'subject' ? parentFoldKeys(r, isCollapsed) : [])],
  })

/**
 * Everything on the Status page with buttons, in the order the looks draw them: the targets j and k move between. The
 * goal's buttons come first, as its section does, then the milestones a look draws, each with the rows it draws after
 * it. A parent's own target holds its fold. `isUnfolded` says whether the look has a work fold open, and
 * `isCollapsed` which parents the person folded.
 */
export function statusKeyRows(
  page: StatusPage,
  isUnfolded: (id: string) => boolean = () => false,
  isCollapsed: IsCollapsed = () => false,
): StatusKeyTarget[] {
  const toTarget = rowTarget(isCollapsed)

  return [
    { id: GOAL_KEYS_ID, keys: goalKeyPlan(page) },
    ...shownMilestones(page.goal).flatMap(m => [
      { id: m.id, keys: parentFoldKeys(m, isCollapsed) },
      ...milestoneRows(m, isCollapsed).map(toTarget),
    ]),
    ...unfoldedRows(page.rows, isUnfolded, isCollapsed).map(toTarget),
  ].filter(t => t.keys.length > 0)
}

/**
 * The target whose keys work: the selected one while it still has buttons, else the first that opens an ask, else the
 * first that is not only a fold, else the first. An ask holds up work and a missing goal does not, so View wins over
 * Set a goal.
 */
export function statusSelected(
  page: StatusPage,
  selectedId: string | null,
  isUnfolded: (id: string) => boolean = () => false,
  isCollapsed: IsCollapsed = () => false,
): StatusKeyTarget | null {
  const targets = statusKeyRows(page, isUnfolded, isCollapsed)
  const opensAsk = (t: StatusKeyTarget) => t.keys.some(k => k.press.action === 'show-row' && k.press.tab === 'needsYou')
  const isFold = (t: StatusKeyTarget) => t.keys.every(k => ['toggle-fold', 'toggle-collapse'].includes(k.press.action))

  return (
    targets.find(t => t.id === selectedId) ??
    targets.find(opensAsk) ??
    targets.find(t => !isFold(t)) ??
    targets[0] ??
    null
  )
}

/** The goal's text field's placeholder. */
export const GOAL_FIELD = { placeholder: 'An outcome to work toward' } as const

/** The label of the goal field's submit button: Set for a new goal, while none runs, and Save for an edit of the goal. */
export const goalSubmitLabel = (page: StatusPage): string => (page.goal === null || page.goal.isMet ? 'Set' : 'Save')
