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
import { reasonsId, reasonsOf } from '../src/control-lines'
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

function explainKey(k: PlannedKey, areReasonsShown: boolean): Planned {
  const key = plannedKey(k)
  if ('action' in k && k.action.isOut) return key
  if (!areReasonsShown) return { ...key, label: 'Explain' }

  return key.label === 'Explain' ? { ...key, label: explainMore } : key
}

const linesText = (lines: readonly (readonly string[])[]): string[] =>
  lines.filter(l => l.length > 0).map(l => l.join(' | '))

export function drawnLines(row: RowBlock): string[] {
  const labelOf = (id: string) => row.buttons.find(b => b.id === id)?.label ?? `no button ${id}`
  const lines = row.body
    .filter(l => l.optionIds !== undefined)
    .map(l => [...(l.optionIds ?? []), ...(l.endId ? [l.endId] : [])])
  const onLines = new Set(lines.flat())
  const waiting = row.buttons.filter(b => !onLines.has(b.id)).map(b => b.id)

  return linesText([...lines, waiting].map(ids => ids.map(labelOf)))
}

export function plannedLines(ui: LookUi, view: SessionView, row: RowView): string[] {
  const points = pointsButton(ui, view, row)
  const plan = rowKeyPlan(row, true, { isSendHeld: false })
  const names = row.item?.options ?? []
  const hasReasons = row.item !== null && reasonsOf(row.item, names).length > 0
  const keysOf = (k: PlannedKey) => {
    if (points && pressOf(k) === 'previews') return []
    if (hasReasons && pressOf(k) === 'explain') return [explainKey(k, ui.optionsShown.includes(reasonsId(row.id)))]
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
  const places = [placed.links, placed.main, placed.lines, placed.quiet].flat()
  const misplaced = controls.filter(c => places.filter(p => p === c).length !== 1)
  if (misplaced.length > 0) throw new Error(`${row.id} does not place once: ${misplaced.map(c => c.label).join(', ')}`)
  const isOpen = !placed.isFolding || ui.optionsShown.includes(row.id)
  const labels = (of: readonly Planned[]) => of.map(c => c.label)
  const main = [...labels(placed.main), ...(placed.isFolding ? [isOpen ? less : more] : [])]
  const mainLine = main.length > 0 ? [...main, later] : []
  const quietLine = [...labels(placed.quiet), ...(main.length > 0 ? [] : [later])]
  const answerLines = labels(placed.lines).map(l => [l])
  const waiting = [...labels(placed.lines), ...labels(placed.quiet)]

  return linesText([labels(placed.links), mainLine, ...(isOpen ? [...answerLines, quietLine] : [waiting])])
}
