import { allRows } from './rows'
import type { RowView } from './rows'
import type { SessionView } from './session-view'
import type { Draft, DraftPointAnswer, Item, LastAction, PointSend, SentReply, UiState } from '../../types'
import { answerKey } from '../domain/point-answers'
import { itemWithSent, latestAnswers, sendsToKeep } from '../domain/point-sends'
import { askedOf, isResponse } from '../domain/responses'
import { holdsSomeSent, isSamePart } from './draft-parts'
import type { DraftParts, SentPart } from './draft-parts'

/**
 * Whether the change of a row's draft from `before` to `after` leaves nothing of the reply last sent on it. Answers to
 * other points do not change the ones sent.
 */
export function editsSentReply(
  sent: (SentPart & Pick<SentReply, 'isDraftCleared'>) | undefined,
  before: DraftParts | undefined,
  after: DraftParts,
): boolean {
  return sent !== undefined && !sent.isDraftCleared && holdsSomeSent(before, sent) && !holdsSomeSent(after, sent)
}

/** The item of row `id`, as the session has it. */
export const itemOf = (view: SessionView, id: string): Item | null => allRows(view).find(r => r.id === id)?.item ?? null

/** The item of row `id`, as `itemWithSent` gives it. */
export function itemAsSent(view: SessionView, id: string): Item | null {
  const item = itemOf(view, id)

  return item ? itemWithSent(item, view.lastActions[id], view.sendingAnswers ?? []) : null
}

/** The latest answer sent to each point of question `id`, from any app. */
export const latestIn = (view: SessionView, id: string) =>
  latestAnswers(view.lastActions[id], view.sendingAnswers ?? [])

/**
 * The answers to question `id` that the person has not sent: those in `draft`, and each lost one that `draft` neither
 * has another answer for nor took back. A comment field left blank is no answer.
 */
export function unsentPointAnswers(
  view: SessionView,
  id: string,
  draft: Draft | undefined,
): Record<string, DraftPointAnswer> {
  const answers = { ...draft?.points }
  for (const [name, { at, answer, went }] of Object.entries(latestIn(view, id))) {
    const key = answerKey(answers, name)
    const isAnswered = key !== undefined && answers[key]?.comment?.trim() !== ''
    if (went !== 'lost' || draft?.tookBack?.[name] === at || isAnswered) continue
    if (key !== undefined) delete answers[key]
    answers[name] = answer
  }

  return answers
}

/** The earlier send of answers in `last` that is `sent`, or undefined when `last` has none. */
const earlierSendOf = (sent: SentReply, last: LastAction | undefined): PointSend | undefined =>
  sent.points &&
  last?.earlierSends?.findLast(
    s => s.at > (sent.atBefore ?? -Infinity) && isSamePart({ text: '', points: s.points }, sent),
  )

/** What a later press on the row, `last`, says about `sent`, or null when `sent` carried no answers to points. */
export function earlierFate(sent: SentReply, last: LastAction): 'wait' | 'release' | 'keep' | 'unconfirmed' | null {
  if (!sent.points || isReplySaved(sent, last)) return null
  const send = earlierSendOf(sent, last)
  if (!send) return sent.isConfirmed && last.at > (sent.atBefore ?? -Infinity) ? 'release' : null
  const { state } = send.delivery
  if (state === 'arrived' || !sendsToKeep(last).some(s => s.at === send.at)) return 'release'
  if (state === 'unconfirmed') return state

  return state === 'failed' ? 'keep' : 'wait'
}

/** Whether `last`, a row's last action as its host published it, is `sent`. */
export const isReplySaved = (
  sent: Pick<SentReply, 'atBefore' | 'text' | 'points'>,
  last: LastAction | undefined,
): boolean =>
  last?.reply !== undefined &&
  last.at !== sent.atBefore &&
  isSamePart({ text: last.reply.trim(), ...(last.points ? { points: last.points } : {}) }, sent)

/** What row `id` asks as `view` draws it, as `askedOf` hashes it, or undefined for a PR's row or one not listed. */
export function askedIn(view: SessionView, id: string): string | undefined {
  const row = allRows(view).find(r => r.id === id)
  const entry = row?.item ?? row?.finding

  return entry ? askedOf(entry) : undefined
}

/**
 * The rows with a response that no host has saved, as they ask now: its press is still out, or its failure still
 * shows on the row.
 */
export function unsavedResponses(ui: UiState, view: SessionView): ReadonlySet<string> {
  const out = Object.values(ui.pressesOut).flatMap(o => (isResponse(o.action) ? [{ id: o.rowId, asked: o.asked }] : []))
  const failed = Object.entries(ui.errors).map(([id, { asked }]) => ({ id, asked }))
  const isAsAsked = (r: { id: string; asked?: string }) => r.asked === undefined || r.asked === askedIn(view, r.id)

  return new Set([...out, ...failed].filter(isAsAsked).map(r => r.id))
}

/** Whether the last message from row `id` was not sent, or may not have been. */
export function isRowUnsent(ui: UiState, view: SessionView, id: string): boolean {
  const state = view.lastActions[id]?.delivery?.state

  return ui.errors[id] !== undefined || state === 'failed' || state === 'unconfirmed'
}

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

/**
 * Whether `sent`, which `last` does not show arriving, is known not to have reached the agent. A confirmed reply whose
 * row then took another press may have reached it.
 */
export const isReplyUnsent = (sent: SentReply, last: LastAction | undefined): boolean =>
  isReplySaved(sent, last) ||
  !sent.isConfirmed ||
  (sent.deliveryId !== undefined && last?.priorReply?.id === sent.deliveryId && !last.priorReply.arrived) ||
  earlierSendOf(sent, last) !== undefined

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
