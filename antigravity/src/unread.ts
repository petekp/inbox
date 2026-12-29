import { reopenedOnRefusal, saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import { withAnswersTakenBack } from '../../core/domain/point-answers'
import { reopenRefusedDone, withFailure } from '../../core/view/press-reducer'
import type { LastAction, Session } from '../../types'
import type { Holding } from './deliver'

function pendingDeliveryId(last: LastAction | undefined): string | undefined {
  const delivery = last?.delivery
  const isPending = delivery?.state === 'queued' || delivery?.state === 'unconfirmed'

  return isPending ? delivery.id : undefined
}

/**
 * The messages agy has not read: those held back, and those typed whose prompt has not reached the hooks while their
 * press still waits. A message whose press settled as unconfirmed may have been read, as when it joined a draft.
 */
export function unreadIds(s: Holding): string[] {
  const isWaiting = (x: Holding['sent'][number]) => x.phase !== 'uncertain' && x.phase !== 'accepted'
  const typed = s.sent.flatMap(x => (x.deliveryId !== null && isWaiting(x) ? [x.deliveryId] : []))

  return [...new Set([...s.held.map(h => h.deliveryId), ...typed])]
}

/**
 * Refuses the unread messages `deliveryIds` as a refused send does: their rows read Not sent with `reason`, an answer
 * they carried reopens its question, and a Done message they carried reopens its tasks. For messages agy will not read, as after the
 * session ended or the inbox restarted.
 */
export function refusedUnread<S extends Holding>(s: S, deliveryIds: readonly string[], reason: string): S {
  const refused = new Set(deliveryIds)
  const isUnread =
    s.held.some(h => refused.has(h.deliveryId)) || s.sent.some(x => x.deliveryId !== null && refused.has(x.deliveryId))
  if (!isUnread) return s
  let { lastActions, ledger, told } = s
  for (const deliveryId of refused) {
    const sentRows = s.sent.flatMap(x => (x.deliveryId === deliveryId && x.row !== null ? [x.row] : []))
    const pendingRows = Object.keys(lastActions).filter(id => pendingDeliveryId(lastActions[id]) === deliveryId)
    const rows = [...new Set([...pendingRows, ...sentRows])]
    for (const id of rows) {
      const last = lastActions[id]
      if (!last) continue
      lastActions = withFailure(lastActions, [id], last.at, reason, deliveryId)
      const now = lastActions[id]
      const isRowFailed = now?.delivery?.state === 'failed' && now.delivery.id === deliveryId
      if (isRowFailed) ({ ledger, told } = reopenedOnRefusal({ ledger, told }, id, last.at))
    }
    const woken = ledger.closed.filter(c => c.doneNotification?.id === deliveryId && !rows.includes(c.id))
    lastActions = woken.reduce((actions, c) => {
      const last = actions[c.id]
      return last ? withFailure(actions, [c.id], last.at, reason, deliveryId) : actions
    }, lastActions)
    ledger = reopenRefusedDone(ledger, deliveryId)
    for (const x of s.sent) {
      if (x.deliveryId !== deliveryId || x.row === null || x.pressedAt === null) continue
      lastActions = withFailure(lastActions, [x.row], x.pressedAt, reason, deliveryId)
      ledger = withAnswersTakenBack(ledger, x.row, x.pressedAt)
    }
  }

  return {
    ...s,
    lastActions,
    ledger,
    told,
    sent: s.sent.filter(x => x.deliveryId === null || !refused.has(x.deliveryId)),
    held: s.held.filter(h => !refused.has(h.deliveryId)),
  }
}

/** Saves the refusal of held messages to the commands they carried, read from the state before the refusal. */
export async function saveRefusedCommands(
  commands: CommandStore | undefined,
  before: Session,
  deliveryIds: readonly string[],
  reason: string,
): Promise<void> {
  const outcome = { state: 'rejected' as const, reason }
  for (const id of deliveryIds) {
    const ids = before.sent.find(sent => sent.deliveryId === id)?.commandIds ?? []
    await saveDeliveryOutcome(commands, { ids, arrived: false }, id, outcome)
  }
}
