import type { SessionKey } from '../../core/domain/session-tree'
import type { SettledRow } from '../../core/view/scoped-settled'
import { isAnswerLine, type RowBlock } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { rowFeedbackOf } from './draw-scoped-ask'
import { replyHintTo } from './draw-scoped-buttons'
import type { PageRows } from './draw-scoped-rows'
import { settledRowBlock } from './draw-settled'

/** What Cancel or Undo on a settled row is sent with, and the reply that Cancel puts back in the row's field. */
function undoTarget(
  { row, state, undoWhen }: SettledRow,
  o: { id: string; sessionKey: SessionKey; sessionName: string },
): ScopedActionTarget {
  const { id, sessionKey, sessionName } = o
  const held = state.reply === undefined ? {} : { heldReply: { text: state.reply, hint: replyHintTo(sessionName) } }

  return {
    id,
    sessionKey,
    press: { action: 'undo', id: row.id },
    label: state.undoLabel,
    preconditions: [...undoWhen],
    closedAt: state.at,
    ...held,
  }
}

/** A settled row of one of several sessions, in the form its session's page gives it, with its live Undo or Cancel. */
export function scopedSettledBlock(
  { key, sessionKey, shortName }: { key: string; sessionKey: SessionKey; shortName: string },
  settled: SettledRow,
  { ui, actions, lookup, clock }: PageRows,
  place: Pick<RowBlock, 'source' | 'tree'> & { depth?: number } = {},
): RowBlock {
  const id = `scoped:${key}`
  const undoId = `${key} undo`
  const age = clock.ageOf(settled.row.openAgeAt ?? 0)
  const block = settledRowBlock(settled.row, settled.state, { id, undoId, age })
  const error = rowFeedbackOf(id, settled.row.id, lookup(sessionKey), ui.pressErrors)
  if (block.buttons.some(b => !b.isOut))
    actions.set(undoId, undoTarget(settled, { id: undoId, sessionKey, sessionName: shortName }))

  const { source, ...rest } = place
  const from = source === undefined || isAnswerLine(block) ? {} : { source }

  return { ...block, ...rest, ...from, opens: sessionKey, feedback: error ?? block.feedback }
}
