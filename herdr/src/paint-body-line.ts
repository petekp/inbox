import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { RowPart } from '../../core/view/row-parts'
import type { BodyLine, Button } from './blocks'
import { BUTTON_LABEL_X, bodyTextColor } from './paint-theme'
import type { Paint } from './paint-theme'
import { partedTextEl, resultEl, styledTextEl, wordEls } from './paint-text'
import { answersEl, trunkEl } from './paint-tree'
import { partX } from './row-columns'
import type { RowColumns } from './row-columns'

type DrawnLine = Omit<BodyLine, 'part'> & { part: RowPart; color?: Color | null; isOneLine?: boolean }

/**
 * A line under a row's title, `above` under the part above it, in the column its part takes. `color` draws its text in
 * place of its tone's color, and `isOneLine` cuts it to one line.
 */
export const bodyLineEl = (l: DrawnLine, above: number, p: Paint, x: RowColumns, isSelected: boolean): Element => {
  const { t } = p
  const textColor = l.color ?? bodyTextColor(t, l, isSelected ? t.selected : t.background)
  const textX = partX(l.part, x) + (l.isOptionNote ? BUTTON_LABEL_X : 0)
  const isResult = l.part === 'result' || l.part === 'titleStatus'
  const line = l.isOneLine
    ? resultEl(l.text, textColor, textX, t, true).pt(above)
    : l.words
      ? styledTextEl(l.words, textColor, p.mono, t).pl(textX).pt(above)
      : l.lead
        ? h_flex()
            .flex_wrap()
            .pl(textX)
            .pt(above)
            .children([...wordEls(l.lead, t.foreground), ...wordEls(l.text, textColor)])
        : isResult
          ? resultEl(l.text, textColor, textX, t).pt(above)
          : partedTextEl(l.text, textColor, textX, t).pt(above)

  return line.relative().children(l.tree === 'trunk' ? [trunkEl(x, 0, null, t, isSelected)] : [])
}

/**
 * The line of an open row that draws `answers`, `above` under the part above it, with the trunk from `trunkTop` down to
 * their arm, or past it unless they are the row's last.
 */
export const answerLineEl = (
  l: BodyLine,
  answers: Button[],
  above: number,
  p: Paint,
  x: RowColumns,
  isSelected: boolean,
  isInert: boolean,
  trunkTop: number,
): Element => {
  const isLast = l.tree === 'last'

  return h_flex()
    .relative()
    .min_w(0)
    .pt(above)
    .child(answersEl(answers, p, x, isInert, isLast, isSelected))
    .child(trunkEl(x, trunkTop, isLast ? above - trunkTop : null, p.t, isSelected))
}
