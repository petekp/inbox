import type { Block } from './blocks'
import type { KeyMove } from './keys'
import type { PointBlock } from './points-block'
import { isPointFieldId } from './points-place'

const COMMENT_STEPS: ReadonlyMap<string, 1 | -1> = new Map([
  ['tab', 1],
  ['shift-tab', -1],
])

const openField = (name: string | null): KeyMove => ({ is: 'event', event: { type: 'point-field', name } })

/**
 * The comment Tab goes to: the next point's, or the one before with Shift. With no field open it is the first point
 * without an answer, or the last point with Shift. Past either end the open field stays.
 */
function stepComment(blocks: readonly Block[], typing: string | null, by: 1 | -1): KeyMove {
  const points = blocks.filter((b): b is PointBlock => b.kind === 'point')
  const at = points.findIndex(p => p.fieldId === typing)
  const hasAnswer = (p: PointBlock) => p.buttons.some(b => b.shows === 'ok' || b.shows === 'sentOk') || p.hasComment
  const first = by === 1 ? (points.find(p => !hasAnswer(p)) ?? points[0]) : points.at(-1)
  const next = at < 0 ? first : points[at + by]

  return next ? openField(next.name) : { is: 'show-selected' }
}

/** The move a key makes on the page of a question's points. While a comment's field is open, other keys type into it. */
export function pointsKeyMove(key: string, blocks: readonly Block[], typing: string | null): KeyMove {
  const step = COMMENT_STEPS.get(key)
  if (step !== undefined) return stepComment(blocks, typing, step)
  if (typing !== null) return key === 'escape' && isPointFieldId(typing) ? openField(null) : null
  if (key === 'escape' || key === 'backspace') return { is: 'back' }

  return key === '?' ? { is: 'help' } : null
}
