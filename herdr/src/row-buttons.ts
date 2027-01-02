import { localEffects } from '../../core/domain/help-steps'
import type { RowPress } from '../../core/domain/presses'
import { rowKeyPlan, rowPlanWarning } from '../../core/view/action-plan'
import type { PlannedKey, RowKeyPlan } from '../../core/view/action-plan'
import { answerName } from '../../core/view/answer-names'
import { withGoThere } from '../../core/view/go-there'
import { pointsButton, pointsLabel } from '../../core/view/points-page'
import { isPrPress } from '../../core/view/pr-press'
import type { PrPress } from '../../core/view/pr-press'
import { roleOfPress, type ControlsKind } from '../../core/view/row-controls'
import { replyHint } from '../../core/view/rows'
import type { ActionView, RowView } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'
import type { PressKind } from '../../types'
import { button, sessionButtons } from './blocks'
import type { BodyLine, Button, Does } from './blocks'
import { controlLines, reasonsOf } from './control-lines'
import { askPrDoes, outsideOf } from './draw-prs'
import type { LookScreen, LookUi } from './draw'

type DoesScreen = Pick<LookScreen, 'agent' | 'view'>

/** What a row's press does. A Local step lists its opens and copies, which the look runs itself. */
function rowDoes(row: RowView, press: RowPress | PrPress, kind: PressKind, { agent, view }: DoesScreen): Does {
  if (isPrPress(press)) return askPrDoes(view, press, kind)
  if (press.action === 'type') return { is: 'type', rowId: row.id, text: '', hint: replyHint(row, agent) }
  if (press.action === 'discard') return { is: 'leave', rowId: row.id, isDiscard: true }
  const effects = kind === 'local' ? localEffects(row, press) : []

  return { is: 'press', press, effects, kind }
}

/** What a row's button reads: an answer's name, and any other press's label. */
function labelOf(row: RowView, { press, label }: Pick<ActionView, 'press' | 'label'>): string {
  const options = row.item?.options ?? []

  return press.action === 'answer' && label === press.option ? answerName(options, press.option) : label
}

/** The row's buttons in the plan's order: its options or its results, then its keys, then its follow-ups. */
function rowButtons(
  row: RowView,
  plan: RowKeyPlan,
  screen: DoesScreen,
  isCommentsShown: boolean,
  points: Button | null = null,
): Button[] {
  const { options, results, keys, more, sessionKey } = plan
  const answers = options.map((o, n): Button => ({
    ...button(
      `${row.id} ${n}`,
      labelOf(row, o.action),
      o.action.emphasis,
      rowDoes(row, o.action.press, o.action.kind, screen),
      o.hotkey ?? null,
    ),
    isOut: o.action.isOut,
    role: 'answer',
  }))

  const keyButton = (k: PlannedKey, n: number): Button => {
    const id = `${row.id} ${options.length + n}`
    if (k.slot === 'allOptions') {
      const showOptions = [{ id: row.id, isShown: !isCommentsShown }]
      return button(id, k.label, k.emphasis, { is: 'view', change: { showOptions } }, k.hotkey ?? null)
    }
    if (k.slot === 'retry') return button(id, k.label, k.emphasis, rowDoes(row, k.press, k.kind, screen))
    const { action } = k
    const does = rowDoes(row, action.press, action.kind, screen)

    return {
      ...button(id, labelOf(row, action), action.emphasis, does, k.hotkey ?? null),
      isOut: action.isOut,
      role: roleOfPress(action.press.action),
      ...(action.isFollowUp ? { isFollowUp: true as const } : {}),
      ...(action.icon === 'open' ? { isOpening: true as const } : {}),
    }
  }

  const isReply = (k: PlannedKey) => 'action' in k && k.action.press.action === 'type'
  const isPreviews = (k: PlannedKey) => 'action' in k && k.action.press.action === 'previews'
  const lineOf = (k: PlannedKey, n: number) => {
    if (points && isPreviews(k)) return []
    const drawn = keyButton(k, results.length + n)
    return points && isReply(k) ? [points, drawn] : [drawn]
  }

  return [
    ...answers,
    ...results.map((k, n): Button => keyButton(k, n)),
    ...sessionButtons(row.id, sessionKey),
    ...[...keys, ...more].flatMap(lineOf),
  ]
}

/** The way to the page of the row's points, with how many are answered, or null on a row that has none. */
function pointsButtonOf(row: RowView, ui: LookUi, view: SessionView): Button | null {
  const points = pointsButton(ui, view, row)
  if (!points) return null
  const { hotkey, event } = points
  const emphasis = row.item?.options.length ? 'normal' : 'primary'

  return button(`${row.id} points`, pointsLabel(points), emphasis, { is: 'points', event }, hotkey)
}

function kindOf(row: RowView, points: Button | null): ControlsKind {
  const isPointsAlone = points !== null && !row.item?.options.length
  if (row.state.is !== 'open' || isPointsAlone || row.type === 'pr' || row.type === 'dialog') return 'plain'

  return row.type
}

/** An open row's buttons, the lines they stand on, and the warning their presses carry in a stopped session. */
export function openRowButtons(
  row: RowView,
  ui: LookUi,
  screen: LookScreen,
  text: string | null,
): { body: BodyLine[]; buttons: Button[]; warning: string | null } {
  const isShown = (id: string) => ui.optionsShown.includes(id)
  const isCommentsShown = isShown(row.id)
  const named = row.item ? (screen.named?.(row.item) ?? null) : null
  const plan = withGoThere(rowKeyPlan(row, row.type !== 'pr' || isCommentsShown, outsideOf(screen)), named)
  const points = pointsButtonOf(row, ui, screen.view)
  const lines = controlLines(rowButtons(row, plan, screen, isCommentsShown, points), {
    id: row.id,
    kind: kindOf(row, points),
    isTyping: ui.typing === row.id,
    isShown,
    reasons: row.item ? reasonsOf(row.item, row.item.options) : [],
    canPutOff: row.state.is === 'open',
  })

  return { ...lines, warning: rowPlanWarning(plan, screen.isSendHeld, text) }
}

/** The buttons a settled row still has beside its Undo, such as Try again. */
export const settledRowButtons = (row: RowView, screen: LookScreen): Button[] =>
  rowButtons(row, rowKeyPlan(row, true, outsideOf(screen)), screen, false)
