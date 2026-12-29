import type { PointsPageUi } from '../../types'
import { givenAnswers, pointStates } from '../domain/point-answers'
import type { SessionView } from './session-view'
import { itemAsSent, unsentPointAnswers } from './ui-controller-sent-reply'
import type { UiState } from './ui-controller-types'

/** The page of question `id`'s points as it opens, on the first point the person has not answered. */
export function pointsPageAt(ui: Pick<UiState, 'drafts'>, view: SessionView, id: string): PointsPageUi {
  const answers = givenAnswers(unsentPointAnswers(view, id, ui.drafts[id]))
  const states = pointStates(itemAsSent(view, id)?.points ?? [], answers)

  return { id, at: states.find(s => !s.isAnswered)?.point.name ?? null, isBefore: false, field: null }
}
