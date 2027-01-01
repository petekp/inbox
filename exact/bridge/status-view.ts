import { renderVersion } from './render-version'
import { createHash } from 'node:crypto'
import type { ChoiceKeys } from './choice-keys'
import type { PrLineKey } from './pr-line-keys'
import { toneColor } from './row-view'
import type { AllowedAction, ViewIdentity } from './row-view'
import { NO_STEPS, projectSteps, statusAction } from './steps-view'
import { projectSuggested } from './suggested-view'
import type { RowPress } from '../../core/domain/presses'
import type { GoalBar } from '../../core/view/goal-bar'
import { GOAL_HEADING, goalNotes, NO_GOAL_TEXT } from '../../core/view/status-goal-page'
import { goalKeyPlan, goalSubmitLabel, GOAL_FIELD } from '../../core/view/status-keys'
import type { StatusKey } from '../../core/view/status-keys'
import type { EmptyTab } from '../../core/view/empty-tab'
import type { SessionView } from '../../core/view/session-view'
import { WAS_PREFIX } from '../../core/view/status-page'
import { suggestionKeys } from '../../core/view/suggested-goals'
import type { Result } from '../app.contract'

type StatusOptions = {
  folds?: readonly string[]
  command?: {
    binding: ViewIdentity
    version: string
    /** When the goal shown was set and when the last undone start was, so a Start or an Undo that comes back is a new press. */
    goalSetAt: readonly (number | null)[]
    /** When the last press on the goal was and when the goal was removed, so a Remove, or its Undo, that comes back is a new press. */
    goalPressedAt: readonly (number | null)[]
    allowed: Map<string, AllowedAction>
    actions: readonly string[]
  }
  resume?: { key: string; disabled: boolean } | null
  choices?: ReadonlyMap<string, ChoiceKeys>
  prKeys?: ReadonlyMap<string, PrLineKey>
  empty?: EmptyTab | null
  result?: Result<'loadInbox'>['statusResult']
}

/** The goal's progress bar, with every slot the bar has, so a segment that comes or goes fades in its place. */
function segmentsOf(bar: GoalBar | null) {
  const slots = bar === null ? [] : Array.from({ length: bar.slots }, (_, n) => bar.segments[n])

  return {
    statusSegments: slots.map((s, n) => ({
      id: String(n),
      state: s?.state ?? 'spare',
      color: s?.tone ? toneColor(s.tone) : '',
    })),
    statusBarLabel: bar?.label ?? '',
  }
}

export function projectStatus(
  { statusPage: page, steps }: Pick<SessionView, 'statusPage' | 'steps'>,
  { folds = [], command, resume = null, choices, prKeys, empty: emptyTab = null, result = [] }: StatusOptions = {},
) {
  const hasParts = steps.needsYou !== null || steps.other !== null
  const empty = hasParts ? null : emptyTab
  const goal = page.goal
  const isSuggestion = (text: string) => page.suggested.some(s => s.text === text)
  const mapGoalKey = (key: StatusKey) => {
    const result = statusAction(key)
    const press: RowPress | null =
      key.press.action === 'type-goal'
        ? { action: 'type', id: 'goal', text: '', ...(isSuggestion(key.press.text) ? { from: key.press.text } : {}) }
        : key.press.action === 'remove-goal' || key.press.action === 'restore-goal'
          ? { action: key.press.action, id: 'goal' }
          : key.press.action === 'start-goal' || key.press.action === 'undo'
            ? { ...key.press, id: 'goal' }
            : null
    if (!command || !press) return result
    const supported = command.actions.includes(press.action) && command.actions.includes('remove-goal')
    const isStartOrUndo = press.action === 'start-goal' || press.action === 'undo'
    const isRemoveOrRestore = press.action === 'remove-goal' || press.action === 'restore-goal'
    const drawnFor = isStartOrUndo ? command.goalSetAt : isRemoveOrRestore ? command.goalPressedAt : []
    const token = createHash('sha256')
      .update(JSON.stringify([command.binding, command.version, press, ...drawnFor]))
      .digest('hex')
    command.allowed.set(token, { press, disabled: !supported })
    return { ...result, key: token, disabled: !supported }
  }
  const goalKeys = empty?.under?.is === 'set-goal' ? empty.under.keys : goalKeyPlan(page)
  const statusHeadingActions = goalKeys.map(mapGoalKey)
  const statusSuggested = projectSuggested(page, id => folds.includes(id), mapGoalKey)
  // A press request does not say which suggestion the person picked, and a goal field stays open while another one leads.
  const suggestionActions = page.suggested.flatMap(s => suggestionKeys(s.text)).map(mapGoalKey)
  const isGoalShown = !empty && (goal !== null || page.suggested.length === 0)
  const statusActions = [...statusHeadingActions, ...suggestionActions, ...statusSuggested.others]
  const emptyFieldActions = [...statusHeadingActions, ...statusSuggested.others]
  const projection = {
    statusGoalHint: GOAL_FIELD.placeholder,
    statusGoalId: 'goal',
    statusNameId: 'name',
    statusGoalKey: emptyFieldActions.find(a => a.action === 'type-goal' && !a.disabled)?.key ?? '',
    statusSubmitLabel: goalSubmitLabel(page),
    statusLabel: isGoalShown ? (goal?.label ?? GOAL_HEADING) : '',
    statusMark: empty ? '' : (goal?.mark?.mark ?? ''),
    statusMarkColor: !empty && goal?.mark ? toneColor(goal.mark.tone) : toneColor(),
    statusHasGoal: !empty && goal !== null,
    statusIsMet: !empty && (goal?.isMet ?? false),
    statusTitle: empty ? empty.title : isGoalShown ? (goal?.text ?? NO_GOAL_TEXT) : '',
    statusDetail: empty ? (empty.hint ?? '') : '',
    ...segmentsOf(empty ? null : (steps.goal?.bar ?? null)),
    statusNotes: empty
      ? []
      : goalNotes(goal)
          .filter(n => n.kind === 'was')
          .map(n => ({ kind: n.kind, text: WAS_PREFIX + n.text })),
    statusHeadingActions,
    statusActions,
    ...(empty
      ? { ...NO_STEPS, statusRows: [] }
      : projectSteps(steps, id => folds.includes(id), resume, choices, prKeys)),
    statusResult: empty ? [] : result,
    statusSuggested,
  }
  return { ...projection, statusVersion: renderVersion(projection) }
}
