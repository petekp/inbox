import type { Draft, LastAction, PointAnswer, SentReply } from '../../types'
import { sameText } from '../domain/ask-words'
import { isSameAnswer } from '../domain/point-answers'
import type { PointAnswers } from '../domain/point-answers'
import { holdsPart, holdsSent, holdsSomeSent, withDraft, withoutSent, withPart } from './draft-parts'
import type { SentPart } from './draft-parts'
import type { SessionView } from './session-view'
import { GOAL_KEYS_ID } from './status-keys'
import { writingOn } from './timing'
import {
  earlierFate,
  isReplySaved,
  isReplyUnsent,
  isReplyWaiting,
  mayStillBeTaken,
  opensWithoutSentText,
  replyDeliveryId,
} from './ui-controller-sent-reply'
import type { UiState } from './ui-controller-types'

/** Whether row `id`'s draft still holds the reply last sent on it. */
export function isSentDraft(ui: UiState, id: string): boolean {
  const sent = ui.sentReplies[id]

  return sent !== undefined && holdsSent(ui.drafts[id], sent)
}

/**
 * `ui` as row `id`'s field, or its points page, opens. A reply of that kind which its host still holds leaves the
 * draft, so the agent does not get it twice.
 */
export function withWaitingReplyOut(
  ui: UiState,
  view: SessionView,
  id: string,
  opens: 'field' | 'points',
): { draft: Draft | undefined; sentReplies: UiState['sentReplies'] } {
  const sent = ui.sentReplies[id]
  const draft = ui.drafts[id]
  const isOfKind = sent !== undefined && (sent.points !== undefined) === (opens === 'points')
  const left = sent === undefined ? draft : withoutSent(draft, sent)
  const isWaiting =
    isOfKind && left !== draft && opensWithoutSentText(sent, view, id, ui.pressesOut[sent.pressId]?.rowId === id)
  if (!isWaiting) return { draft, sentReplies: ui.sentReplies }

  return {
    draft: left,
    sentReplies: { ...ui.sentReplies, [id]: { ...sent, isDraftCleared: true } },
  }
}

/**
 * Row `row`'s draft as reply `sent` leaves on it. An earlier reply of the other kind leaves it, unless the person
 * changed that one since. Answers to points stay until their message arrived.
 */
export function draftSending(ui: UiState, view: SessionView, row: string, sent: SentPart, now: number): Draft {
  const before = ui.drafts[row]
  const prior = ui.sentReplies[row]
  const isPriorOfOtherKind = prior !== undefined && (prior.points === undefined) !== (sent.points === undefined)
  const isPriorOpen = prior?.points !== undefined && sentFate(ui, view, row, now) !== 'release'
  const isPriorOver = isPriorOfOtherKind && !isPriorOpen
  const since = before?.since ?? now
  const withPrior = prior && isPriorOpen && prior.isDraftCleared ? withPart(before, prior, since) : before
  const draft = isPriorOver ? withoutSent(before, prior) : withPrior

  return sent.points
    ? { text: '', ...draft, since, points: { ...sent.points } }
    : { ...withPart(draft, sent, since), since }
}

/** `keep` is final, and `unconfirmed` keeps the words too, but the reply may still arrive. */
type SentFate = 'wait' | 'release' | 'keep' | 'unconfirmed'

/** Whether press `action` on row `id` takes back the reply sent there. The goal's Undo takes off a started goal, whose press had no words. */
export const takesBackReply = (action: string, id: string): boolean => action === 'undo' && id !== GOAL_KEYS_ID

/** What the view says about a sent reply: still on its way, arrived, refused, or not confirmed yet. A typed goal arrived once it is saved. */
export function sentFate(ui: UiState, view: SessionView, row: string, now: number): SentFate {
  const sent = ui.sentReplies[row]
  if (sent === undefined) return 'keep'
  const isGoalSaved = row === GOAL_KEYS_ID && (sent.isConfirmed || isReplySaved(sent, view.lastActions[row]))
  if (isGoalSaved) return 'release'
  const isOut = ui.pressesOut[sent.pressId]?.rowId === row || mayStillBeTaken(sent, now)

  return replyFate(sent, view.lastActions[row], isOut)
}

/** What `last`, the row's last action as its host published it, says about `sent`, while its press `isOut` or not. */
export function replyFate(sent: SentReply, last: LastAction | undefined, isOut: boolean): SentFate {
  // Each point shows the answer that stands on it, so answers can still show as arrived later. A typed reply cannot.
  const unseen = sent.points ? 'unconfirmed' : 'keep'
  if (last === undefined) return sent.atBefore === null && isOut ? 'wait' : sent.isConfirmed ? 'release' : unseen
  const earlier = earlierFate(sent, last)
  if (earlier !== null) return earlier
  if (sent.deliveryId && last.priorReply?.id === sent.deliveryId)
    return last.priorReply.arrived ? 'release' : 'unconfirmed'
  if (!isReplySaved(sent, last)) return isOut ? 'wait' : unseen
  if (isReplyWaiting(sent, last)) return 'wait'
  const state = last.delivery?.state
  if (state === 'unconfirmed') return state

  return state === 'failed' ? 'keep' : 'release'
}

/**
 * `ui` once row `row`'s sent reply did not arrive, for good when `isOver`. What left the draft comes back, unless the
 * person typed other words since. An open field takes nothing until it closes. The draft dates from when the host saved
 * the reply, so it holds the row through a close that came after.
 */
export function replyKept(ui: UiState, view: SessionView, row: string, isOver: boolean, now: number): UiState {
  const sent = ui.sentReplies[row]
  const isUnchanged = !isOver && !sent?.isDraftCleared
  if (sent === undefined || isUnchanged) return ui
  if (!sent.points && ui.typing === row) return ui
  const { [row]: _sent, ...others } = ui.sentReplies
  const draft = ui.drafts[row]
  const last = view.lastActions[row]
  const savedAt = isReplySaved(sent, last) ? last?.at : undefined
  const isReplaced = !sent.points && holdsPart(draft, sent)
  if (!sent.isDraftCleared || !isReplyUnsent(sent, last) || isReplaced)
    return isOver ? { ...ui, sentReplies: others } : ui

  const sentReplies = isOver ? others : { ...others, [row]: { ...sent, isDraftCleared: false } }
  return { ...ui, sentReplies, drafts: { ...ui.drafts, [row]: withPart(draft, sent, savedAt ?? now) } }
}

/** The point of `sent`'s answer that is open in the comment field on row `row`'s points page, or null for none. */
function pointInField(ui: UiState, row: string, sent: SentReply): string | null {
  const field = ui.pointsPage?.id === row ? ui.pointsPage.field : null

  return Object.keys(sent.points ?? {}).find(name => field && sameText(name, field.name)) ?? null
}

/**
 * What of `sent` can leave row `row`'s draft without changing what the person is writing, or null for none. An open points
 * page shows each answer the session has saved in `last`. While a comment is typed there, only answers that arrived can
 * leave, and the one in the field stays.
 */
function partToLeave(ui: UiState, row: string, sent: SentReply, last: LastAction | undefined, hasArrived: boolean) {
  const isPageShowing = last !== undefined && sent.points !== undefined && ui.pointsPage?.id === row
  const isAnswerSettled = isPageShowing && (ui.pointsPage?.field === null || hasArrived)
  if (writingOn(ui) === row && !isAnswerSettled) return null
  if (!sent.points) return sent
  const open = pointInField(ui, row, sent)
  const isLeaving = (name: string) => name !== open && (sent.openPoint ?? name) === name
  const leaving = Object.entries(sent.points).filter(([name]) => isLeaving(name))

  return { text: sent.text, points: Object.fromEntries(leaving) }
}

/**
 * `sent`, which arrived, for as long as an open field holds one of its answers unchanged, or null once none does. When its
 * answers left the draft before, the person gave what the draft holds since.
 */
function leftInField(ui: UiState, row: string, sent: SentReply): SentReply | null {
  if (sent.isDraftCleared) return null
  const open = pointInField(ui, row, sent)
  const answer = open === null ? undefined : sent.points?.[open]
  if (open === null || answer === undefined) return null
  const isHeld = holdsSomeSent(ui.drafts[row], { text: '', points: { [open]: answer } })
  if (!isHeld || (sent.openPoint ?? open) !== open) return null

  return sent.openPoint ? sent : { ...sent, openPoint: open }
}

/** `unsent`, the answers to question `id`, without the one that arrived and that its open field still holds unchanged. */
export function withoutArrivedInField(ui: UiState, id: string, unsent: PointAnswers): PointAnswers {
  const { openPoint, points } = ui.sentReplies[id] ?? {}
  const sent = openPoint === undefined ? undefined : points?.[openPoint]
  const isHeld = (name: string, answer: PointAnswer) =>
    openPoint !== undefined && sent !== undefined && sameText(name, openPoint) && isSameAnswer(answer, sent)

  return Object.fromEntries(Object.entries(unsent).filter(([name, answer]) => !isHeld(name, answer)))
}

/**
 * Deletes each sent reply from its draft, unedited and with its field closed, once the view shows it queued or arrived.
 * Answers on an open points page leave it once they are held too, so that Send there does not send them again. A queued
 * one keeps its record, which brings its words back if it fails. A saved goal keeps none, since only the message about it
 * is queued. An unconfirmed one keeps both, since a host without `isDeliveryHeldUntilRun` saves each send as
 * unconfirmed until the agent takes it. A reply whose Cancel is out keeps its draft, since the view can show the press
 * gone before the Cancel's answer comes.
 */
export function releasedDrafts(ui: UiState, view: SessionView, now: number): UiState {
  let next = ui
  for (const row of Object.keys(ui.sentReplies)) {
    const isTakingBack = Object.values(ui.pressesOut).some(o => o.rowId === row && takesBackReply(o.action, row))
    if (isTakingBack || ui.restoring?.id === row) continue
    const prior = next.sentReplies[row]
    if (!prior) continue
    const deliveryId = replyDeliveryId(prior, view.lastActions[row])
    if (deliveryId && deliveryId !== prior.deliveryId)
      next = { ...next, sentReplies: { ...next.sentReplies, [row]: { ...prior, deliveryId } } }
    const fate = sentFate(next, view, row, now)
    if (fate === 'keep' || fate === 'unconfirmed') next = replyKept(next, view, row, fate === 'keep', now)
    const sent = next.sentReplies[row]
    const last = view.lastActions[row]
    const state = last?.delivery?.state
    const isHeldOnPage = state === 'held' && sent?.points !== undefined && next.pointsPage?.id === row
    const isWaitingToSend = sent !== undefined && isReplySaved(sent, last) && (state === 'queued' || isHeldOnPage)
    const isQueued = isWaitingToSend && row !== GOAL_KEYS_ID
    const leaving = sent && (fate === 'release' || isQueued) && partToLeave(next, row, sent, last, fate === 'release')
    if (!leaving) continue
    const draft = next.drafts[row]
    const left = sent.isDraftCleared ? draft : withoutSent(draft, leaving)
    const isCleared = left !== draft
    if (isQueued && !isCleared) continue
    const { [row]: _sent, ...others } = next.sentReplies
    const kept = isQueued ? { ...sent, isDraftCleared: true } : leftInField(next, row, sent)
    if (kept === sent && !isCleared) continue
    const drafts = isCleared ? withDraft(next.drafts, row, left) : next.drafts
    next = { ...next, drafts, sentReplies: kept ? { ...others, [row]: kept } : others }
  }

  return next
}
