import { isOk, pointStates } from '../domain/point-answers'
import type { PointState } from '../domain/point-answers'
import { kindOf } from '../domain/point-opens'
import { itemWithSent } from '../domain/point-sends'
import type { Item, LastAction } from '../../types'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What a point's line says of the answer sent to it, or null when it has none. */
function answerWord(s: PointState): 'OK' | 'commented' | 'changed' | null {
  if (s.answer === null) return null
  if (!s.isCurrent) return 'changed'

  return isOk(s) ? 'OK' : 'commented'
}

function pointLine(s: PointState): string {
  const { preview } = s.point
  const words = [preview ? kindOf(preview) : null, answerWord(s)].filter(word => word !== null)
  const name = `${s.number}. ${oneLine(s.point.name)}${words.length > 0 ? ` (${words.join(', ')})` : ''}`
  const text = oneLine(s.point.text)

  return text ? `${name}: ${text}` : name
}

/**
 * The points of question `item`, a line to each, for a look that has no page for them. Each has the number
 * `core/domain/inbox-text.ts:pointsText` gives the agent while the question is open, so a
 * typed reply can name a point by it.
 */
export function pointLinesOf(
  item: Item | null,
  last: LastAction | undefined,
  sending: readonly string[],
): string | null {
  const points = item ? itemWithSent(item, last, sending).points : undefined

  return points?.length ? pointStates(points, {}).map(pointLine).join('\n') : null
}
