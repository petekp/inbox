import type { PointView } from '../../core/view/points-page'
import type { PressLine } from './press-line'

export type CaptionLine = { text: string; tone: 'muted' | 'error' | 'changed'; isComment?: true }

/**
 * The lines under the name of `point`. `text` is the point's words, or null where they fill the window. What the last
 * press on its open button did comes first, then what the agent changed, then the person's comment, unless its field is
 * open.
 */
export function captionOf(point: PointView, text: string | null, opened: PressLine | null): CaptionLine[] {
  const isTyping = point.field !== null

  return [
    ...(opened ? [{ text: opened.text, tone: opened.tone === 'error' ? ('error' as const) : ('muted' as const) }] : []),
    ...(point.change === null ? [] : [{ text: point.change, tone: 'changed' as const }]),
    ...(point.comment === null || isTyping
      ? []
      : [{ text: point.comment, tone: 'muted' as const, isComment: true as const }]),
    ...(text === null || text.trim() === '' ? [] : [{ text, tone: 'muted' as const }]),
  ]
}
