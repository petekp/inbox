import { PathBuilder, div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { SPACE_UNIT } from '../../core/view/layout'
import type { SessionKey } from '../../core/domain/session-tree'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { CardBlock, CardMoreBlock } from './card-block'
import type { Block } from './blocks'
import { edgeOf, fillOf } from './paint-frame'
import { firstLineAt, padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { partsOf } from './paint-status-line'
import {
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  SMALL_GAP,
  faintOf,
  pressedFillOf,
  pressedOverOf,
  scopedId,
} from './paint-theme'
import type { Paint } from './paint-theme'

const SESSION_NAME_TEXT = 14
/** The › is as wide as its line, so it ends where the ages under it do. */
const CHEVRON_W = SPACE_UNIT
const CHEVRON_H = 3 * SPACE_UNIT
const CHEVRON_PATH = PathBuilder.stroke(1)
  .move_to('12.5%', '25%')
  .line_to('87.5%', '50%')
  .line_to('12.5%', '75%')
  .build()

/** The › that says a press opens a page, on a line of text. */
const chevronEl = (color: Color): Element =>
  h_flex()
    .flex_none()
    .w(CHEVRON_W)
    .h(LINE_HEIGHT)
    .items_center()
    .child(window.paint_path(CHEVRON_PATH, color).w(CHEVRON_W).h(CHEVRON_H))

type Pressable = { b: Block; label: string; opens: SessionKey; header: string; isSelected: boolean }

/**
 * The layers that make all of `b` one press, which opens a session's page: the fill of a hover or press, under what the
 * block draws, and `bright`, a copy of its quiet part in the text color, over it. The copy fades in on hover, since the
 * kit styles an element only on its own hover.
 */
function pressLayers(
  { b, label, opens, header, isSelected }: Pressable,
  bright: Element,
  p: Paint,
  isInert: boolean,
): { under: Element; over: Element } {
  const { t } = p
  const fill = fillOf(b)
  const layer = () => div().absolute().top(fill.top).bottom(0).left(fill.left).right(fill.right)
  const under = layer()
    .id(scopedId(`press ${b.id}`, p))
    .rounded(fill.radius)
    .when(!isInert, e =>
      e
        .accessibility_label(label)
        .when(!isSelected, h => h.hover(s => s.bg(t.hover)))
        .active(s => s.bg(isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t)))
        .on_click((e, cx) => {
          const isSecondClick = e.click_count > 1
          if (isSecondClick) return
          p.open(opens, cx, header)
        }),
    )
  const over = layer()
    .id(scopedId(`bright ${b.id}`, p))
    .opacity(isSelected ? 1 : 0)
    .when(!isInert, e => e.hover(s => s.opacity(1)))
    .child(bright.absolute().top(firstLineAt(b) - fill.top))

  return { under, over }
}

/** A session's header on All: its name, with a quiet › at the end of its line, over what it does now. */
export function cardEl(b: CardBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const edge = edgeOf(b)
  const press = {
    b,
    label: `${SESSION_CARD_COPY.open}: ${b.name}`,
    opens: b.opens,
    header: b.id,
    isSelected: b.isSelected,
  }
  const brightChevron = chevronEl(t.foreground).right(edge - fillOf(b).right)
  const { under: fill, over } = pressLayers(press, brightChevron, p, isInert)
  const isCoordinator = b.card?.isFramed === true
  const name = partEl(
    'name',
    div()
      .min_w(0)
      .flex_shrink_1()
      .whitespace_normal()
      .font_semibold()
      .text_size(isCoordinator ? HEAD_TEXT : SESSION_NAME_TEXT)
      .child(b.name),
  )
  const under = partEl(
    'under',
    v_flex()
      .text_color(t.muted)
      .children(
        [b.origin, b.sentence].filter(text => text !== null).map(text => div().whitespace_normal().child(text)),
      ),
  )

  return div()
    .relative()
    .line_height(`${LINE_HEIGHT}px`)
    .child(fill)
    .child(
      nestedEl(v_flex(), `indent ${b.id}`, b.depth, p, 0, edge)
        .pl(edge)
        .pt(firstLineAt(b))
        .pb(padOf(b))
        .child(
          h_flex()
            .items_start()
            .child(name)
            .when(b.note !== null, e =>
              e.child(
                div()
                  .flex_none()
                  .ml(INSET)
                  .text_color(t.muted)
                  .child(b.note ?? ''),
              ),
            )
            .child(div().flex_1().min_w(INSET))
            .child(chevronEl(faintOf(t))),
        )
        .child(
          div()
            .pr(CHEVRON_W + INSET)
            .child(under),
        ),
    )
    .child(over)
}

/** The line that ends a card's rows and opens the page the rest are on. */
export function cardMoreEl(b: CardMoreBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const edge = edgeOf(b)
  const words = (color: Color) => h_flex().gap(SMALL_GAP).text_color(color).child(b.text).child(chevronEl(color))
  const press = { b, label: b.text, opens: b.opens, header: b.header, isSelected: false }
  const brightWords = words(t.foreground).left(edge + b.depth * p.step - fillOf(b).left)
  const { under: fill, over } = pressLayers(press, brightWords, p, isInert)

  return div()
    .relative()
    .child(fill)
    .child(nestedEl(h_flex(), `indent ${b.id}`, b.depth, p, 0, edge).pl(edge).py(padOf(b)).child(words(t.muted)))
    .child(over)
}
