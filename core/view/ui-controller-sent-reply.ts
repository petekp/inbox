import type { RowView } from './rows'
import type { SessionView } from './session-view'
import type { LastAction, SentReply, UiState } from '../../types'

/** Whether `last`, a row's last action as its host published it, is `sent`. */
export const isReplySaved = (sent: SentReply, last: LastAction | undefined): boolean =>
  last !== undefined && last.at !== sent.atBefore && last.reply?.trim() === sent.text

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
