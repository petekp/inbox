import { answersLabel, givenAnswers } from '../../core/domain/point-answers'
import type { RowPress } from '../../core/domain/presses'
import type { SentPart } from '../../core/view/draft-parts'
import type { PrPress } from '../../core/view/pr-press'
import { allRows } from '../../core/view/rows'
import type { SessionView } from '../../core/view/session-view'

/** The words or answers `press` sends, or null when it sends none. */
export function partOf(press: RowPress | PrPress): SentPart | null {
  if (press.action === 'type') return { text: press.text.trim() }

  return press.action === 'answer-points' ? { text: '', points: givenAnswers(press.answers) } : null
}

/** `sent` as row `id` of `view` names it: a reply by its words, and answers by how many points they leave answered. */
export function namedPart(view: SessionView | null, id: string, sent: SentPart): SentPart {
  if (!sent.points) return sent
  const points = view && allRows(view).find(r => r.id === id)?.item?.points

  return points ? { ...sent, text: answersLabel(points, sent.points) } : sent
}
