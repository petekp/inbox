import { isOk, pointStates } from '../domain/point-answers'
import type { PointState } from '../domain/point-answers'
import { kindOf } from '../domain/point-opens'
import { noPictureText } from '../domain/point-pictures'
import { itemWithSent } from '../domain/point-sends'
import type { Item, LastAction } from '../../types'
import { CHILD_GAP_PT } from './layout'
import type { RowView } from './rows'

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

/** What a point's line says of the answer sent to it, or null when it has none. */
function answerWord(s: PointState): 'OK' | 'commented' | 'changed' | null {
  if (s.answer === null) return null
  if (!s.isCurrent) return 'changed'

  return isOk(s) ? 'OK' : 'commented'
}

function pointLine(s: PointState): string {
  const { preview, noPicture } = s.point
  const words = [preview ? kindOf(preview) : null, answerWord(s)].filter(word => word !== null)
  const name = `${s.number}. ${oneLine(s.point.name)}${words.length > 0 ? ` (${words.join(', ')})` : ''}`
  const text = oneLine(s.point.text)

  return [text ? `${name}: ${text}` : name, ...(noPicture ? [`(${noPictureText(noPicture)})`] : [])].join(' ')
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

/**
 * The least space above and between a question's points, which wrap, so each one reads as one item nested under the
 * question.
 */
export const POINT_GAP_PT = CHILD_GAP_PT

/** What a row's `pointLines` draw as: a block to each of a question's points, and a merge order in one block. */
export const pointBlocks = ({ type, pointLines }: Pick<RowView, 'type' | 'pointLines'>): string[] =>
  pointLines ? (type === 'pr' ? [pointLines] : pointLines.split('\n')) : []

/** `POINT_GAP_PT` above each of `count` points, in points. The first has it too, so the list stands apart from the text over it. */
export const pointTopPt = (count: number): number => (count > 1 ? POINT_GAP_PT : 0)

/**
 * The blank rows above each point in a look drawn in whole rows, given the rows each one takes. Two points of one row
 * each sit flush, since their numbers already stand in one column. The first has a blank row when any other has one.
 */
export function pointGapRows(rows: number[]): number[] {
  const between = rows.slice(1).map((below, n) => (Math.max(rows[n] ?? 0, below) > 1 ? 1 : 0))

  return rows.length > 0 ? [Math.max(0, ...between), ...between] : []
}
