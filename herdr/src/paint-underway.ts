import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { SPACE_UNIT, TEXT_END_BEARING_PT } from '../../core/view/layout'
import { RUNNING_PULSE_MS } from '../../core/view/timing'
import type { Block } from './blocks'
import type { UnderwayBlock } from './card-block'
import { fillOf } from './paint-frame'
import { firstLineAt, padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { pressLayers } from './paint-press-layers'
import { partsOf } from './paint-status-line'
import { INSET, LINE_HEIGHT, MARK_W, colorOf, faintOf } from './paint-theme'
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
 * What a session does now. The whole row goes to the session's terminal, and Go there at its end brightens as the
 * pointer is over the row. A row with no way there takes no press and shows no hover.
 */
export function underwayEl(b: UnderwayBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { goThere } = b
  const { partEl, areButtonsLeaving } = partsOf('underway', b.id, null, p)
  const goThereEl = (label: string, color: Color) => div().flex_none().text_color(color).child(label)
  const line = h_flex()
    .items_start()
    .child(partEl('mark', dotEl(b.isWorking, t)))
    .child(
      partEl(
        'name',
        div()
          .flex_1()
          .min_w(0)
          .whitespace_normal()
          .text_color(b.isWorking ? t.foreground : t.muted)
          .child(b.text),
      ),
    )
    .children(goThere ? [partEl('buttons', goThereEl(goThere.label, t.muted).ml(INSET).mr(-TEXT_END_BEARING_PT))] : [])
  const content = nestedEl(h_flex(), `indent ${b.id}`, b.depth, p)
    .pl(p.edge)
    .pt(firstLineAt(b))
    .pb(padOf(b))
    .child(line.flex_1().min_w(0))
  const row = div().relative().line_height(`${LINE_HEIGHT}px`)
  if (!goThere) return row.child(content)
  const layers = pressLayers(
    {
      b,
      label: `${goThere.label}: ${b.text}`,
      press: (cx, isAll) => p.press(goThere, cx, isAll),
      isSelected: false,
    },
    [goThereEl(goThere.label, t.foreground).right(p.edge - fillOf(b, p).right - TEXT_END_BEARING_PT)],
    p,
    isInert || areButtonsLeaving,
  )

  return row.child(layers.under).child(content).child(layers.over)
}
