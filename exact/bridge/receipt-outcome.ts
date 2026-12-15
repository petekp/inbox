import { actionId } from '../../core/domain/press-labels'
import type { HerdrPressOutcome, LastAction } from '../../types'
import type { PreparedReceipt } from './receipt-store'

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
  const isReply = receipt.press.action === 'type'
  const replyArrived =
    last?.action === actionId(receipt.press) && last.reply === receipt.text.trim() && last.delivery?.state === 'arrived'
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
