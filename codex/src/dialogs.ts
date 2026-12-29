// Notes the dialogs a Codex turn opened and words their activity lines.

import { dialogActivity } from '../../core/domain/catch-up-text'
import { noteDialogs } from '../../core/domain/dialogs'
import { closeItem } from '../../core/domain/ledger-close'
import type { Session } from '../../types'
import { dialogAnswersOf } from './dialog-reply'
import type { Dialog } from './rollout-turns'

/**
 * The activity lines for a dialog of a turn: one with the answers dialog replies gave its questions, and one with its
 * questions still open. An inbox reply answers one question, so a dialog can end a turn partly answered. With
 * `isDismissed`, the dialog's turn was interrupted, so the questions left unanswered were dismissed, not still open.
 */
export function dialogLines(d: Pick<Dialog, 'questions' | 'answers'>, isDismissed = false): string[] {
  const isAnswered = (index: number) => d.answers[index] !== undefined
  const answered = d.questions.filter((_, index) => isAnswered(index))
  const open = d.questions.filter((_, index) => !isAnswered(index))
  const pairs = d.questions.flatMap((q, index) => (isAnswered(index) ? [`"${q.question}"="${d.answers[index]}"`] : []))

  return [
    ...(answered.length > 0 ? [dialogActivity(answered, { kind: 'answered', answer: pairs.join(', ') })] : []),
    ...(open.length > 0 ? [dialogActivity(open, { kind: isDismissed ? 'dismissed' : 'open' })] : []),
  ]
}

/**
 * Notes the dialogs the agent opened in a turn. A dialog row with no call id cannot be answered, so it is left out.
 * So is a dialog a user message followed in its turn: that message started a new inbox turn, so the dialog's copy is
 * not in the turn it would be noted in, and a question of the new turn with the same options would pass for it.
 */
export function noteTurnDialogs<S extends Session>(s: S, dialogs: Dialog[]): S {
  return noteDialogs(
    s,
    dialogs.filter(d => d.callId !== null && !d.isFollowedByMessage),
  )
}

/** `s` with each open row whose dialog question the message `text` answers, in the dialog's reply form, closed with that answer. */
export function withDialogAnswers<S extends Session>(s: S, text: string, now: number): S {
  const ledger = dialogAnswersOf(text).reduce((l, { callId, index, answer }) => {
    const row = l.items.find(i => i.dialog?.callId === callId && i.dialog.index === index)

    return row ? closeItem(l, row.id, { how: 'answered', outcome: answer }, now) : l
  }, s.ledger)

  return ledger === s.ledger ? s : { ...s, ledger }
}
