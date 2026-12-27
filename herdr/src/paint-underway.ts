import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { MIN_TEXT_COLUMN_PT, SPACE_UNIT, TEXT_END_BEARING_PT } from '../../core/view/layout'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import { BUTTON_LABEL } from '../../core/view/tones'
import type { Block } from './blocks'
import type { UnderwayBlock } from './card-block'
import { fillOf } from './paint-frame'
import { firstLineAt, padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { pressLayers } from './paint-press-layers'
import { partsOf } from './paint-status-line'
import { INSET, LINE_HEIGHT, MARK_W, colorOf, faintOf, quietLabelOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

const DOT_SIZE = 2 * SPACE_UNIT

/** A green dot that pulses while the session works, and a hollow ring while it does not. */
const dotEl = (isWorking: boolean, t: Theme): Element => {
  const dot = div()
    .w(DOT_SIZE)
    .h(DOT_SIZE)
    .rounded(DOT_SIZE / 2)

  return h_flex()
    .flex_none()
    .w(MARK_W)
    .h(LINE_HEIGHT)
    .items_center()
    .child(
      isWorking
        ? dot.bg(colorOf(t, 'success')).loop('opacity', { from: 1, to: 0.3, period: RUNNING_PULSE_MS })
        : dot.border(1).border_color(faintOf(t)),
    )
}

/**
 * What a session does now. The whole row goes to the session's terminal, and Go there brightens as the pointer is over
 * the row. It ends the first line, or goes under a sentence it would leave less than `MIN_TEXT_COLUMN_PT`. A row with no
 * way there takes no press and shows no hover.
 */
export function underwayEl(b: UnderwayBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { goThere } = b
  const { partEl, areButtonsLeaving } = partsOf('underway', b.id, null, p)
  const textRoom = Math.max(0, p.rowTextRoom - b.depth * p.step)
  const sentence = () => div().flex_1().min_w(Math.min(MIN_TEXT_COLUMN_PT, textRoom)).whitespace_normal().child(b.text)
  const goThereEl = (label: string, color: Color) =>
    div().flex_none().mr(-TEXT_END_BEARING_PT).font_weight(BUTTON_LABEL.weight).text_color(color).child(label)
  const lineOf = (mark: Element, texts: Element[]) =>
    h_flex()
      .flex_1()
      .min_w(0)
      .items_start()
      .child(mark)
      .child(h_flex().flex_1().min_w(0).flex_wrap().items_start().gap_x(INSET).children(texts))
  const content = nestedEl(h_flex(), `indent ${b.id}`, b.depth, p)
    .pl(p.edge)
    .pt(firstLineAt(b))
    .pb(padOf(b))
    .child(
      lineOf(partEl('mark', dotEl(b.isWorking, t)), [
        partEl('name', sentence().text_color(b.isWorking ? t.foreground : t.muted)),
        ...(goThere ? [partEl('buttons', goThereEl(goThere.label, quietLabelOf(t)))] : []),
      ]),
    )
  const row = div().relative().line_height(`${LINE_HEIGHT}px`)
  if (!goThere) return row.child(content)
  const fill = fillOf(b, p)
  const brightGoThere = div()
    .left(0)
    .right(0)
    .child(
      nestedEl(h_flex(), `bright indent ${b.id}`, b.depth, { ...p, edge: p.edge - fill.right })
        .pl(p.edge - fill.left)
        .child(lineOf(div().flex_none().w(MARK_W), [sentence().opacity(0), goThereEl(goThere.label, t.foreground)])),
    )
  const layers = pressLayers(
    {
      b,
      label: `${goThere.label}: ${b.text}, ${b.isWorking ? 'working' : 'not working'}`,
      press: (cx, isAll) => p.press(goThere, cx, isAll),
      isSelected: false,
    },
    [brightGoThere],
    p,
    isInert || areButtonsLeaving,
  )

  return row.child(layers.under).child(content).child(layers.over)
}
