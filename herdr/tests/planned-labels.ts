import { rowKeyPlan } from '../../core/view/action-plan'
import type { PlannedKey } from '../../core/view/action-plan'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import { answerName } from '../../core/view/answer-names'
import { actionLabel } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { sessionButtons } from '../src/blocks'
import type { LookUi } from '../src/draw'

const labelOf = (k: PlannedKey) => (k.slot === 'allOptions' || k.slot === 'retry' ? k.label : actionLabel(k.action))

const pressOf = (k: PlannedKey) => ('action' in k ? k.action.press.action : null)

export function plannedLabels(ui: LookUi, view: SessionView, row: RowView): string[] {
  const points = pointsButton(ui, view, row)
  const { options, results, keys, more, sessionKey } = rowKeyPlan(row, true, { isSendHeld: false })
  const names = row.item?.options ?? []
  const keyLabels = (k: PlannedKey) => {
    if (points && pressOf(k) === 'previews') return []
    return points && pressOf(k) === 'type' ? [pointsLabel(points), labelOf(k)] : [labelOf(k)]
  }

  return [
    ...options.map(o => answerName(names, o.action.label)),
    ...results.map(labelOf),
    ...sessionButtons(row.id, sessionKey).map(b => b.label),
    ...[...keys, ...more].flatMap(keyLabels),
  ]
}
