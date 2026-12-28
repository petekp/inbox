import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { DOT } from '../../core/view/rows'
import { FROM, type RowFrom } from '../../core/view/scoped-from'
import { SMALL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { partX } from './row-columns'
import type { RowColumns } from './row-columns'

/**
 * The line that names the session an open row came from, `above` under the part above it: "From", the session's name,
 * then its agent and machine. A name too long for the line is cut at its end, and the agent and machine after it stay
 * whole. `trunk` is the row's connector where it passes the line.
 */
export function fromLineEl(
  { name, origin }: RowFrom,
  above: number,
  { t }: Paint,
  x: RowColumns,
  trunk: Element | null,
): Element {
  const cutEl = (text: string) => div().min_w(0).truncate().child(text)

  return h_flex()
    .relative()
    .min_w(0)
    .items_center()
    .pl(partX('from', x))
    .pt(above)
    .text_color(t.muted)
    .child(div().flex_none().mr(SMALL_GAP).child(FROM))
    .children(name === null ? [] : [cutEl(name)])
    .children(origin === null ? [] : [name === null ? cutEl(origin) : div().flex_none().child(`${DOT}${origin}`)])
    .children(trunk ? [trunk] : [])
}
