import type { Child, Session } from '../../types'
import type { SummaryStep } from '../domain/session-tree'
import { clipLabel } from '../domain/text'
import { segmentStateOf } from '../view/goal-bar'
import { goalPage, isMilestoneRunning, reachesMilestone } from '../view/status-goal-page'
import { stepName } from '../view/steps-holds'

const MAX_STEP_NAME = 80

/** The steps of a session's goal, and which of the unfinished ones an ask or a helper is linked to. */
export type StepLinks = {
  /** In the order the session's Status draws them, without the dropped ones. */
  steps: SummaryStep[]
  /** The ids of the steps that ask `askId` holds up. */
  heldUpBy: (askId: string) => string[]
  /** The id of the step that the work of helper `child` serves, or null. */
  servedBy: (child: Child) => string | null
}

export function stepLinksOf(s: Session): StepLinks {
  const { overview, items } = s.ledger
  const { goal } = goalPage(overview, items, s.presence.isTurnRunning)
  const nameOf = new Map(overview?.milestones.map(m => [m.id, stepName(m)]))
  const steps = (goal?.milestones ?? [])
    .filter(m => m.place !== 'dropped')
    .map((m): SummaryStep => ({
      id: m.id,
      name: clipLabel((nameOf.get(m.id) ?? m.name).trim(), MAX_STEP_NAME),
      state: segmentStateOf(m),
      isRunning: isMilestoneRunning(m),
    }))
  const linkedTo = (links: readonly string[]) =>
    overview
      ? steps.filter(step => step.state !== 'done' && reachesMilestone(overview, links, step.id)).map(step => step.id)
      : []

  return {
    steps,
    heldUpBy: askId => linkedTo(overview?.askSubjects[askId] ?? []),
    servedBy: ({ subjectId }) => (subjectId === null ? null : (linkedTo([subjectId])[0] ?? null)),
  }
}
