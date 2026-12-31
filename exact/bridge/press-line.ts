import type { LastAction } from '../../types'
import { feedbackOf, feedbackText, hasAge, isFailure } from '../../core/view/feedback'
import { shortAgo } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'

/** How the presses `last` of the PR row `id` went, as the page draws it under the row. */
export function pressLine(
  id: string,
  last: LastAction | undefined,
  turns: SessionView['turns'],
  now: number,
): { feedback: string; failed: boolean } {
  const value = feedbackOf(id, last, undefined, turns, now)
  if (value === null) return { feedback: '', failed: false }
  const age = hasAge(value) ? ` · ${shortAgo(now - value.at)}` : ''

  return { feedback: feedbackText(value, 'codex') + age, failed: isFailure(value) }
}
