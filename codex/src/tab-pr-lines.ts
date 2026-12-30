import { ago } from '../../core/domain/text'
import { DOT } from '../../core/view/rows'
import {
  feedbackOf,
  besideNotSent,
  feedbackText,
  feedbackTone,
  hasAge,
  holdsStatusWhileOut,
  type Feedback,
  type FeedbackTone,
} from '../../core/view/feedback'
import { prMarkId, isBlockPressShown } from '../../core/view/pr-rows'
import { isDismissed } from '../../core/view/pr-views'
import type { PrView } from '../../types'
import type { TabView as View } from './core'
import { SENDING } from '../../core/view/unshown-press'
import { errorOf } from './tab-ui'
import { outOn, outPending } from './tab-press'
import { noteOf } from './tab-parts'

/** A press status, and its age after it, which draws faint. */
export type PressLine = { id: string; text: string; age: string | null; tone: FeedbackTone; result: Feedback | null }

/** A PR block's press status, under its buttons. */
export function prLastLine(v: View, pr: PrView): PressLine | null {
  return pressLine(v, prMarkId(pr.ref), !isDismissed(v.lastActions, pr.ref) && isBlockPressShown(pr, v.lastActions))
}

/**
 * A press's status under its buttons. `showsLast` says whether it draws the row's last press once that is saved. A
 * Mark press out, such as Dismiss, draws none of its own, as `holdsStatusWhileOut` says.
 */
export function pressLine(v: View, id: string, showsLast: boolean): PressLine | null {
  const out = outOn(id)
  const shownOut = out && !holdsStatusWhileOut(out.kind) ? out : null
  const pending = shownOut ? outPending(v, id) : null
  const plain = (text: string, tone: FeedbackTone = 'muted'): PressLine => ({ id, text, age: null, tone, result: null })
  const f = showsLast ? feedbackOf(id, v.lastActions[id], undefined, v.turns, v.at) : null
  if (pending) {
    const shown = besideNotSent(pending, f)
    return plain(feedbackText(shown, 'codex'), feedbackTone(shown))
  }
  if (shownOut && shownOut.pending === null) return plain(SENDING)
  const error = errorOf(id)
  if (error) return plain(error, 'error')
  const note = noteOf(id)
  if (note) return plain(note)
  if (!f) return null

  return {
    ...plain(feedbackText(f, 'codex'), feedbackTone(f)),
    age: hasAge(f) ? `${DOT}${ago(v.at - f.at)}` : null,
    result: f,
  }
}
