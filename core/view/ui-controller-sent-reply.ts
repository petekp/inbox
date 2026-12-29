import { allRows } from './rows'
import type { RowView } from './rows'
import type { SessionView } from './session-view'
import type { Item, LastAction, SentReply, UiState } from '../../types'
import { unconfirmedAnswers, withoutUnconfirmed } from '../domain/point-answers'
import { holdsSent, isSamePart } from './draft-parts'
import type { DraftParts, SentPart } from './draft-parts'

/** Whether the change of a row's draft from `before` to `after` edits the reply last sent on it. */
export function editsSentReply(
  sent: (SentPart & Pick<SentReply, 'isDraftCleared'>) | undefined,
  before: DraftParts | undefined,
  after: DraftParts,
): boolean {
  return sent !== undefined && !sent.isDraftCleared && holdsSent(before, sent) && !holdsSent(after, sent)
}

export const isStillSending = (view: SessionView, id: string) => view.sendingReplies?.includes(id) === true

/** The answers to question `id` that nothing says arrived. Another app or an earlier run can have sent them. */
export const unconfirmedIn = (view: SessionView, id: string) =>
  unconfirmedAnswers(view.lastActions[id], isStillSending(view, id))

/** The item of row `id` without its `unconfirmedIn` answers. */
export function itemAsSent(view: SessionView, id: string): Item | null {
  const item = allRows(view).find(r => r.id === id)?.item

  return item ? withoutUnconfirmed(item, unconfirmedIn(view, id)) : null
}

/** Whether `last`, a row's last action as its host published it, is `sent`. */
export const isReplySaved = (
  sent: Pick<SentReply, 'atBefore' | 'text' | 'points'>,
  last: LastAction | undefined,
): boolean =>
  last?.reply !== undefined &&
  last.at !== sent.atBefore &&
  isSamePart({ text: last.reply.trim(), ...(last.points ? { points: last.points } : {}) }, sent)

/** Whether the host saved `sent` and still holds it, for its Cancel or until the agent can take it. */
export function isReplyWaiting(sent: SentReply, last: LastAction | undefined): boolean {
  const state = last?.delivery?.state

  return isReplySaved(sent, last) && (state === 'held' || state === 'queued')
}

/** Whether a host may still take `sent`, which an earlier run of the look sent. */
export const mayStillBeTaken = (sent: Pick<SentReply, 'waitsUntil'>, now: number): boolean =>
  sent.waitsUntil !== undefined && now < sent.waitsUntil

export function replyDeliveryId(sent: SentReply, last: LastAction | undefined): string | undefined {
  if (sent.deliveryId || !isReplySaved(sent, last)) return sent.deliveryId
  return last?.delivery?.state === 'unconfirmed' ? last.delivery.id : undefined
}

export function opensWithoutSentText(
  sent: SentReply,
  view: SessionView | null | undefined,
  row: string,
  isOut: boolean,
): boolean {
  if (sent.isDraftCleared) return false
  const last = view?.lastActions[row]
  if (!isReplySaved(sent, last)) return isOut
  const sending =
    sent.isDraftCleared === undefined &&
    last?.delivery?.state === 'unconfirmed' &&
    (isOut || view?.sendingReplies?.includes(row) === true)
  return isReplyWaiting(sent, last) || sending
}

/** Whether `last`, a later press, keeps `sent` as an earlier one that nothing says arrived. */
export const isUnconfirmedPrior = (sent: SentReply, last: LastAction | undefined): boolean =>
  sent.deliveryId !== undefined &&
  ((last?.priorReply?.id === sent.deliveryId && !last.priorReply.arrived) || last?.priorAnswers?.id === sent.deliveryId)

/**
 * Whether `sent`, which `last` does not show arriving, is known not to have reached the agent. A confirmed reply whose
 * row then took another press may have reached it.
 */
export const isReplyUnsent = (sent: SentReply, last: LastAction | undefined): boolean =>
  isReplySaved(sent, last) || !sent.isConfirmed || isUnconfirmedPrior(sent, last)

/**
 * Whether the host took the reply sent on row `r`, though its press is still out: the row reads that reply as queued or
 * arrived. Herdr can cut off the look as it hears how a press ended, and the look then hears it up to a minute later.
 */
export function isReplyTaken(ui: UiState, view: SessionView, r: RowView): boolean {
  const sent = ui.sentReplies[r.id]
  const last = view.lastActions[r.id]
  const isRead = r.feedback?.is === 'queued' || r.feedback?.is === 'done'
  const out = Object.values(ui.pressesOut).findLast(p => p.isReply && p.rowId === r.id)
  const isSaved = sent === undefined ? last?.at !== out?.atBefore : isReplySaved(sent, last)

  return isRead && isSaved
}
