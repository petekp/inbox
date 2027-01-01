// Cancel of the answers to a question's points. The client can lose its end, and the app can close before the session shows
// it, so the session says whether the answers came back.

import { isSentAt } from '../../core/domain/point-answers'
import { withPart } from '../../core/view/draft-parts'
import type { SessionView } from '../../core/view/session-view'
import { eventOf, stepped, viewOf } from './points-session'
import type { Cancel, Move, Press, Session } from './points-session'

/** Whether a point of question `rowId` still has an answer that was sent at `heldAt`, under any given since. */
function isAnswerKept({ known: { source } }: Session, { rowId, heldAt }: Cancel): boolean {
  const asked = source.items.find(({ id }) => id === rowId) ?? source.closed.find(({ id }) => id === rowId)?.item

  return heldAt !== undefined && asked?.points?.some(({ answer }) => isSentAt(answer, heldAt)) === true
}

/** Whether the answers of `cancel` were taken back, or null while their message is still held. */
function isTakenBack(at: Session, view: SessionView, cancel: Cancel): boolean | null {
  const last = view.lastActions[cancel.rowId]
  if (last?.at === cancel.heldAt) return last?.delivery?.state === 'held' ? null : false
  const isSendKept = last?.earlierSends?.some(send => send.at === cancel.heldAt) === true

  return !isSendKept && !isAnswerKept(at, cancel)
}

const settled = (at: Session, pressId: number, error: string | null, isUnconfirmed: boolean, now: number): Session =>
  stepped(at, { type: 'press-settled', pressId, outcome: { error, note: null, isUnconfirmed } }, now).at

/** `at` with the answers that `cancel` took back ready to send again, and the reply that carried them gone. */
function withAnswersBack(at: Session, { pressId, rowId, points }: Cancel, now: number): Session {
  const draft = withPart(at.ui.drafts[rowId], { text: '', points }, now)
  const { [rowId]: sent, ...others } = at.ui.sentReplies
  const sentReplies = sent && sent.pressId < pressId ? others : at.ui.sentReplies

  return { ...at, ui: { ...at.ui, drafts: { ...at.ui.drafts, [rowId]: draft }, sentReplies } }
}

/**
 * `at` with each Cancel ended that the session shows the end of. Until then the answers stay ready to come back, also when
 * a Cancel on another row went out since.
 */
export function withCancelsEnded(before: Session, now: number): Session {
  let at = before
  for (const cancel of before.cancels) {
    const { pressId, rowId, end } = cancel
    const { restoring } = at.ui
    const isRestoring = restoring?.id === rowId
    const hasWorked = isTakenBack(at, viewOf(at, now), cancel)
    if (hasWorked === null) {
      if (isRestoring) at = { ...at, ui: { ...at.ui, restoring: { ...restoring, at: now } } }
      continue
    }
    at = { ...at, cancels: at.cancels.filter(c => c !== cancel) }
    if (hasWorked && !isRestoring) at = withAnswersBack(at, cancel, now)
    at = settled(at, pressId, hasWorked ? null : end || null, !hasWorked, now)
  }

  return at
}

/** `at` as the person presses Cancel on row `id`: one there that the client has heard the end of makes way. */
function withEndedCancelOver(at: Session, id: string, now: number): Session {
  const out = at.cancels.find(({ rowId, end }) => rowId === id && end !== null)

  return out ? settled(at, out.pressId, null, true, now) : at
}

/** `before` after `move`, with the press its host sends for it. */
export function moveOn(before: Session, move: Move, now: number): { at: Session; press: Press | null } {
  const isEnd = ({ pressId }: Cancel) => move.type === 'press-settled' && pressId === move.pressId
  if (before.cancels.some(isEnd)) {
    const cancels = before.cancels.map(cancel => (isEnd(cancel) ? { ...cancel, end: move.text } : cancel))

    return { at: withCancelsEnded({ ...before, cancels }, now), press: null }
  }
  const ended = withCancelsEnded(before, now)
  const at = move.type === 'undo' ? withEndedCancelOver(ended, move.id, now) : ended
  const step = stepped(at, eventOf(at.ui, viewOf(at, now), move), now)
  const { restoring } = step.at.ui
  if (step.press?.action !== 'undo' || !restoring?.points) return step
  const { id: pressId, row: rowId } = step.press
  const cancel = { pressId, rowId, points: restoring.points, heldAt: restoring.heldAt, end: null }
  const others = step.at.cancels.filter(c => c.rowId !== rowId)

  return { ...step, at: { ...step.at, cancels: [...others, cancel] } }
}
