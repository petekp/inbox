import { rowKeyPlan } from '../../core/view/action-plan'
import type { PlannedKey } from '../../core/view/action-plan'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import { actionLabel } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { sessionButtons } from '../src/blocks'
import type { LookUi } from '../src/draw'

const labelOf = (k: PlannedKey) => (k.slot === 'allOptions' || k.slot === 'retry' ? k.label : actionLabel(k.action))

const pressOf = (k: PlannedKey) => ('action' in k ? k.action.press.action : null)

export function plannedLabels(ui: LookUi, view: SessionView, row: RowView): string[] {
  const points = pointsButton(ui, view, row)
  const isAllShown = ui.optionsShown.includes(row.id)
  const { options, results, keys, more, sessionKey } = rowKeyPlan(row, isAllShown, { isSendHeld: false })
  const keyLabels = (k: PlannedKey) => {
    if (points && pressOf(k) === 'previews') return []
    return points && pressOf(k) === 'type' ? [pointsLabel(points), labelOf(k)] : [labelOf(k)]
  }

  return [
    ...options.map(o => actionLabel(o.action)),
    ...results.map(labelOf),
    ...sessionButtons(row.id, sessionKey).map(b => b.label),
    ...[...keys, ...more].flatMap(keyLabels),
  ]
}
