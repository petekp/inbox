import type { LastAction, Ledger, SessionStatus } from '../../types'
import type { PressResult } from '../view/press-reducer'
import { canUndoStart, startSuggestion, suggestionsFor, undoStart, withoutUndoneGoal } from './goal-suggestions'
import { messages } from './press-messages'
import type { RowPress } from './presses'
import { withChangeNoted } from './status-freshness'
import { removeGoal, restoreGoal, setTypedGoal } from './status-goal-ops'
import { EMPTY_SESSION_STATUS } from './status-limits'
import { withGoalRemovedFor } from './status-next-goal'

type RecordPress = (kind: LastAction['kind']) => LastAction

const statusIn = (ledger: Ledger): SessionStatus => ledger.overview ?? EMPTY_SESSION_STATUS

const withStatus = (ledger: Ledger, to: SessionStatus, now: number): Ledger => ({
  ...ledger,
  overview: withChangeNoted(statusIn(ledger), to, false, now),
})

/** Whether the agent never read that the person started a goal, since Start's message is held or failed. */
const isStartUnsent = (last: LastAction | undefined): boolean =>
  last?.action === 'start-goal' && (last.delivery?.state === 'held' || last.delivery?.state === 'failed')

/**
 * A press on the Status page's goal: Remove goal, its Undo, or a goal the person typed. Each changes the saved Status at
 * once and sends nothing, except another goal typed over one just started, which the agent was told to begin. Each counts as a change to the page, so the stale line clears. Remove goal notes the work as it
 * stands, as `withGoalRemovedFor` says. A typed goal that rewords the goal keeps its milestones. A goal typed before the
 * first Status starts one.
 */
export function goalPressed(
  ledger: Ledger,
  p: RowPress,
  record: RecordPress,
  now: number,
  last?: LastAction,
): PressResult {
  const o = statusIn(ledger)
  const unchanged: PressResult = { ledger, last: null, effects: [] }
  const changed = (to: SessionStatus): PressResult => ({
    ledger: withStatus(ledger, to, now),
    last: record('mark'),
    effects: [],
  })
  if (p.action === 'remove-goal') {
    if (o.goal === null) return { stale: true }

    return changed(withGoalRemovedFor(removeGoal(o, now), new Set(ledger.items.map(i => i.id))))
  }
  if (p.action === 'restore-goal') {
    const restored = restoreGoal(o)
    if (restored === o) return { stale: true }

    return changed(restored)
  }
  if (p.action !== 'type') return { stale: true }
  const typed = setTypedGoal(withoutUndoneGoal(o, p.text), p.text, now)
  if (typed === o) return unchanged
  if (o.goal === null || typed.goal === null || !canUndoStart(o)) return changed(typed)
  if (canUndoStart(typed)) return { ...changed(typed), last: null }
  if (isStartUnsent(last)) return changed(typed)
  const text = messages.startedGoalChanged(o.goal.text, typed.goal.text)

  return { ...changed(typed), last: record('handoff'), effects: [{ kind: 'send', text, by: null }] }
}

/** The presses that start a suggested goal and take it off again. */
type GoalStartPress = Extract<RowPress, { action: 'start-goal' | 'undo' }>

export const isGoalStartPress = (p: RowPress): p is GoalStartPress => p.action === 'start-goal' || p.action === 'undo'

const suggestionToStart = (o: SessionStatus, text: string, now: number) =>
  suggestionsFor(o, now).find(s => s.text === text)

/** Whether the goal as it stands offers `p`. Start this and Undo each change the goal at once, so neither offers itself again. */
export function offersGoalStartPress(ledger: Ledger, p: GoalStartPress, now: number): boolean {
  const o = statusIn(ledger)

  return p.action === 'start-goal' ? suggestionToStart(o, p.text, now) !== undefined : canUndoStart(o)
}

/**
 * Start this on a suggested goal, or its Undo. Both tell the agent. `hold` keeps Start's message back for a moment, as
 * it does each message that hands off work. When that message never left, Undo sends nothing and `takeBack` gives the
 * goal's press before it. `last` is the last press on the goal.
 */
export function goalStartPressed(
  ledger: Ledger,
  p: GoalStartPress,
  record: RecordPress,
  now: number,
  last: LastAction | undefined,
  hold: (last: LastAction, message: string) => LastAction,
  takeBack: (last: LastAction) => { last: LastAction } | { last: null; dropLast: true },
): PressResult {
  const o = statusIn(ledger)
  if (p.action === 'start-goal') {
    const suggestion = suggestionToStart(o, p.text, now)
    if (suggestion === undefined) return { stale: true }

    return {
      ledger: withStatus(ledger, startSuggestion(o, suggestion, now), now),
      last: hold(record('handoff'), messages.startGoal(suggestion)),
      effects: [],
    }
  }
  if (o.goal === null || !canUndoStart(o)) return { stale: true }
  const undone = withStatus(ledger, undoStart(o), now)
  if (last && isStartUnsent(last)) return { ledger: undone, effects: [], ...takeBack(last) }

  return {
    ledger: undone,
    last: record('handoff'),
    effects: [{ kind: 'send', text: messages.goalTakenOff(o.goal.text), by: null }],
  }
}
