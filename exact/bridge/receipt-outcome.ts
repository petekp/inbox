import { actionId } from '../../core/domain/press-labels'
import { isReplyAction } from '../../core/domain/presses'
import type { remoteReceipts } from '../../core/runtime/remote-command-state'
import type { HerdrPressOutcome, LastAction } from '../../types'
import type { PreparedReceipt } from './receipt-store'

type CommandOutcome = ReturnType<typeof remoteReceipts>[string]

/** How long a press may run before its receipt reads unconfirmed, since a host that quit leaves it running. */
const RUNNING_PRESS_MS = 60_000

/** The receipt state of a command its host has reported on, `age` ms after the command was issued. */
export function commandReceiptState(
  outcome: Pick<CommandOutcome, 'state' | 'delivered' | 'pendingDelivery'>,
  age: number,
): string {
  const isDone = outcome.state === 'applied' && !outcome.pendingDelivery
  if (outcome.delivered || isDone) return 'confirmed'
  switch (outcome.state) {
    case 'cancelled':
    case 'stale':
    case 'failed':
    case 'refused':
    case 'expired':
      return outcome.state
    case 'uncertain':
      return 'unconfirmed'
    case 'attempting':
      return age < RUNNING_PRESS_MS ? 'submitted' : 'unconfirmed'
    default:
      return 'submitted'
  }
}

/**
 * A press file's receipt once its host acknowledged it in `lastPress`, or null while it still waits: a reply waits for
 * its message to arrive, fail or go unconfirmed. A refused press ends with the host's reason.
 */
export function acknowledgedReceipt(
  receipt: PreparedReceipt,
  acknowledgement: HerdrPressOutcome,
  last: LastAction | undefined,
): PreparedReceipt | null {
  if (acknowledgement.outcome === 'refused')
    return { ...receipt, ok: false, state: 'refused', error: acknowledgement.why }
  const isReply = isReplyAction(receipt.press.action)
  const isSameReply = receipt.press.action === 'answer-points' || last?.reply === receipt.text.trim()
  const replyArrived = last?.action === actionId(receipt.press) && isSameReply && last.delivery?.state === 'arrived'
  const deliveryFailed = last?.delivery?.state === 'failed'
  const deliveryUnconfirmed = last?.delivery?.state === 'unconfirmed'
  if (acknowledgement.outcome !== 'stale' && isReply && !replyArrived && !deliveryFailed && !deliveryUnconfirmed)
    return null
  const confirmed = acknowledgement.outcome === 'applied' && (!isReply || replyArrived)
  return {
    ...receipt,
    ok: confirmed,
    state: confirmed
      ? 'confirmed'
      : acknowledgement.outcome === 'stale'
        ? 'stale'
        : deliveryFailed
          ? 'failed'
          : 'unconfirmed',
    error: confirmed
      ? ''
      : last?.delivery?.state === 'failed'
        ? last.delivery.reason
        : 'The agent did not confirm this press. Your reply is kept.',
  }
}
