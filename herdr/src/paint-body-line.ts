import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { RowPart } from '../../core/view/row-parts'
import type { BodyLine } from './blocks'
import { bodyTextColor, selectedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { partedTextEl, resultEl, styledTextEl, wordEls } from './paint-text'
import type { RowColumns } from './row-columns'

type DrawnLine = Omit<BodyLine, 'part'> & {
  part: RowPart
  color?: Color | null
  /** An icon before a result's words. */
  labelMark?: string | undefined
}

/** A line under a row's title, `above` under the part above it. `color` draws its text in place of its tone's color. */
export const bodyLineEl = (l: DrawnLine, above: number, p: Paint, x: RowColumns, isSelected: boolean): Element => {
  const { t } = p
  const textColor = l.color ?? bodyTextColor(t, l, isSelected ? selectedFillOf(t) : t.background)
  const textX = x.text
  const isResult = l.part === 'result' || l.part === 'titleStatus'

  return l.words
    ? styledTextEl(l.words, textColor, p.mono, t).pl(textX).pt(above)
    : l.lead
      ? h_flex()
          .flex_wrap()
          .pl(textX)
          .pt(above)
          .children([...wordEls(l.lead, t.foreground), ...wordEls(l.text, textColor)])
      : isResult
        ? resultEl(l.text, textColor, textX, t, l.labelMark).pt(above)
        : partedTextEl(l.text, textColor, textX, t).pt(above)
}
