import { LINE_LEADING_PT } from '../../core/view/layout'
import type { SettledState } from '../../core/view/rows'
import { waitsForQuiet } from '../../core/view/timing'
import type { InputKind } from '../../core/view/ui-controller-types'
import { isUndoLeft } from './settle'
import { lineMotion, stepLines } from './tab-line-steps'
import { UndoButton, type UndoLook } from './tab-parts'
import { partAttrs } from './tab-part-gap'
import { isUndoing } from './tab-press'
import { drawnRows, tabState } from './tab-state'

/**
 * The Undo or Cancel each settled row or PR last drew: how it looked, when its time started, and, for a spent one, when
 * a draw first had it spent.
 */
const undoLines = new Map<string, { look: UndoLook; start: number; spentAt: number | null }>()

const undoMotion = (id: string) => `undo-${id}`

/**
 * Steps the line of the Undo or Cancel under the result of settled row or PR `id`. The line comes with the row's
 * settled form, `wasSettled` false. Once the button stops working on a row that stays, it fades out, and its space
 * closes as any line of the tab that leaves does, once `core/view/timing.ts:waitsForQuiet` lets the list move.
 * `pressOutSince` is when the oldest press still out on the row's tab began.
 */
export function stepUndoLine(
  id: string,
  state: SettledState,
  wasSettled: boolean,
  pressOutSince: number | null,
  now: number,
  changed: Set<string>,
  kept: Set<string>,
) {
  const last = wasSettled ? undoLines.get(id) : undefined
  const start = tabState.ui.undoSeen[id] ?? last?.start ?? now
  const isLive = state.canUndo && (state.delivery === 'waiting' || isUndoLeft(start, now))
  const spentAt = isLive || isUndoing(id) || !last ? null : (last.spentAt ?? now)
  const isSpaceKept =
    spentAt !== null && waitsForQuiet(spentAt, { pressOutSince, listInput: tabState.ui.listInput, now })
  const look = isUndoing(id) ? 'undoing' : isLive ? 'live' : isSpaceKept ? 'spent' : null
  if (look) undoLines.set(id, { look, start, spentAt })
  const lastLines = !wasSettled ? undefined : drawnRows.has(undoMotion(id)) ? [{ id }] : []
  const drawn = stepLines(look ? [{ id }] : [], lastLines, undoMotion, now, changed, kept)
  if (drawn.length === 0) undoLines.delete(id)
}

/** Keeps the line of a settled row or PR that leaves, unstepped, so the button goes with the row. */
export function keepUndoLine(id: string, kept: Set<string>) {
  if (drawnRows.has(undoMotion(id))) kept.add(undoMotion(id))
}

/** The line of settled row or PR `id`'s Undo or Cancel, or null once it is gone. A form that `isLeft` draws a still copy. */
export function UndoLine({
  id,
  state,
  isGoing,
  isLeft,
  onUndo,
}: {
  id: string
  state: SettledState
  isGoing: boolean
  isLeft: boolean
  onUndo: (by: InputKind) => void
}) {
  const line = undoLines.get(id)
  if (!line) return null
  const { look, start } = line
  const { style, ...part } = partAttrs('titleStatus', 'undo')

  return (
    <div
      class="undo-line"
      {...part}
      style={{ ...style, paddingBottom: `${LINE_LEADING_PT}px` }}
      {...(isLeft ? {} : lineMotion(undoMotion(id)))}
    >
      <UndoButton
        undoLabel={state.undoLabel}
        delivery={state.delivery}
        look={look}
        start={start}
        isGoing={isGoing}
        onUndo={onUndo}
      />
    </div>
  )
}
