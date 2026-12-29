import { withMessageNotSent } from '../../core/runtime/message-moves'
import { saveDeliveryOutcome } from '../../core/runtime/remote-command-state'
import type { CommandStore } from '../../core/runtime/remote-command-state'
import type { Session } from '../../types'
import type { Holding } from './deliver'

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
  const refusedAll = deliveryIds.reduce((x, id) => withMessageNotSent(x, id, reason), s)

  return { ...refusedAll, held: s.held.filter(h => !refused.has(h.deliveryId)) }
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
