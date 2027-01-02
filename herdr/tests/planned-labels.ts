import { rowKeyPlan } from '../../core/view/action-plan'
import type { PlannedKey } from '../../core/view/action-plan'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import { answerName } from '../../core/view/answer-names'
import { CONTROLS_COPY, roleOfPress, rowControls } from '../../core/view/row-controls'
import type { ControlRole, ControlsKind } from '../../core/view/row-controls'
import { actionLabel } from '../../core/view/rows'
import type { RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import { sessionButtons } from '../src/blocks'
import type { RowBlock } from '../src/blocks'
import type { LookUi } from '../src/draw'

type Planned = { label: string; role: ControlRole; isRecommended: boolean }

const { more, less, later, explainMore } = CONTROLS_COPY

const planned = (label: string, role: ControlRole = 'unblock', isRecommended = false): Planned => ({
  label,
  role,
  isRecommended,
})

const pressOf = (k: PlannedKey) => ('action' in k ? k.action.press.action : null)

function plannedKey(k: PlannedKey): Planned {
  if (k.slot === 'allOptions' || k.slot === 'retry') return planned(k.label)
  const role = roleOfPress(k.action.press.action)

  return planned(actionLabel(k.action), role, role === 'answer' && k.action.emphasis === 'primary')
}

const linesText = (lines: readonly (readonly string[])[]): string[] =>
  lines.filter(l => l.length > 0).map(l => l.join(' | '))

export function drawnLines(row: RowBlock): string[] {
  const labelOf = (id: string) => {
    const label = row.buttons.find(b => b.id === id)?.label ?? `no button ${id}`
    return label === explainMore ? 'Explain' : label
  }
  const lines = row.body
    .filter(l => l.optionIds !== undefined)
    .map(l => [...(l.optionIds ?? []), ...(l.endId ? [l.endId] : [])])
  const onLines = new Set(lines.flat())
  const waiting = row.buttons.filter(b => !onLines.has(b.id)).map(b => b.id)

  return linesText([...lines, waiting].map(ids => ids.map(labelOf)))
}

export function plannedLines(ui: LookUi, view: SessionView, row: RowView, hasLater: boolean): string[] {
  const points = pointsButton(ui, view, row)
  const plan = rowKeyPlan(row, true, { isSendHeld: false })
  const names = row.item?.options ?? []
  const keysOf = (k: PlannedKey) => {
    if (points && pressOf(k) === 'previews') return []
    return points && pressOf(k) === 'type' ? [planned(pointsLabel(points)), plannedKey(k)] : [plannedKey(k)]
  }
  const controls = [
    ...plan.options.map(o => planned(answerName(names, o.action.label), 'answer', o.action.emphasis === 'primary')),
    ...plan.results.map(plannedKey),
    ...sessionButtons(row.id, plan.sessionKey).map(b => planned(b.label)),
    ...[...plan.keys, ...plan.more].flatMap(keysOf),
  ]
  const isPointsAlone = points !== null && names.length === 0
  const kind: ControlsKind = isPointsAlone || row.type === 'pr' || row.type === 'dialog' ? 'plain' : row.type
  const placed = rowControls(kind, controls)
  const isOpen = !placed.isFolding || ui.optionsShown.includes(row.id)
  const labels = (of: readonly Planned[]) => of.map(c => c.label)
  const main = [...labels(placed.main), ...(placed.isFolding ? [isOpen ? less : more] : [])]
  const end = hasLater ? [later] : []
  const mainLine = main.length > 0 ? [...main, ...end] : []
  const quietLine = [...labels(placed.quiet), ...(main.length > 0 ? [] : end)]
  const answerLines = labels(placed.lines).map(l => [l])
  const waiting = [...labels(placed.lines), ...labels(placed.quiet)]

  return linesText([labels(placed.links), mainLine, ...(isOpen ? [...answerLines, quietLine] : [waiting])])
}
