import { PathBuilder, div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { CardBlock, CardMoreBlock } from './card-block'
import type { Block } from './blocks'
import { fillInsetsOf } from './paint-frame'
import { padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { partsOf } from './paint-status-line'
import {
  EDGE,
  FILL_RADIUS,
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  SMALL_GAP,
  TEXT_PILL_PAD_X,
  faintOf,
  pressedFillOf,
  pressedOverOf,
  scopedId,
} from './paint-theme'
import type { Paint } from './paint-theme'

const SESSION_NAME_TEXT = 14
const CHEVRON_PX = 12
const CHEVRON_PATH = PathBuilder.stroke(1)
  .move_to('37.5%', '25%')
  .line_to('62.5%', '50%')
  .line_to('37.5%', '75%')
  .build()

/** The › that says a press opens a page, on a line of text. */
const chevronEl = (color: Color): Element =>
  h_flex()
    .flex_none()
    .w(CHEVRON_PX)
    .h(LINE_HEIGHT)
    .items_center()
    .child(window.paint_path(CHEVRON_PATH, color).size(`${CHEVRON_PX}px`))

/**
 * A session's header on All: its name, with a quiet › at the end of its line, over what it does now. A press anywhere on
 * it opens the session's page. The › brightens with the header's fill. Its bright copy fades in over it on hover, since
 * the kit styles an element only on its own hover.
 */
export function cardEl(b: CardBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const fill = fillInsetsOf(b, p)
  const pad = padOf(b)
  const layer = () => div().absolute().top(fill.top).bottom(0).left(fill.left).right(fill.right)
  const press = layer()
    .id(scopedId(`press ${b.id}`, p))
    .rounded(FILL_RADIUS)
    .when(!isInert, e =>
      e
        .accessibility_label(`${SESSION_CARD_COPY.open}: ${b.name}`)
        .when(!b.isSelected, h => h.hover(s => s.bg(t.hover)))
        .active(s => s.bg(b.isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t)))
        .on_click((e, cx) => {
          const isSecondClick = e.click_count > 1
          if (isSecondClick) return
          p.select(b.id, cx)
          p.open(b.opens, cx)
        }),
    )
  const isCoordinator = b.card?.isFramed === true
  const chevronAt = (el: Element) => el.absolute().top(0).right(0)
  const bright = layer()
    .id(scopedId(`bright ${b.id}`, p))
    .opacity(b.isSelected ? 1 : 0)
    .when(!isInert, e => e.hover(s => s.opacity(1)))
    .child(
      chevronAt(chevronEl(t.foreground))
        .top(pad)
        .right(EDGE - fill.right),
    )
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
    .child(press)
    .child(
      nestedEl(v_flex(), `indent ${b.id}`, b.depth, p)
        .pl(EDGE)
        .pt(fill.top + pad)
        .pb(pad)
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
            .pr(CHEVRON_PX + INSET)
            .child(under),
        ),
    )
    .child(bright)
}

/** The line that ends a card's rows and opens the page the rest are on. */
export function cardMoreEl(b: CardMoreBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const words = (id: string, color: Color) =>
    h_flex()
      .id(scopedId(`${id} ${b.id}`, p))
      .gap(SMALL_GAP)
      .text_color(color)
      .child(b.text)
      .child(chevronEl(color))

  return nestedEl(h_flex(), `indent ${b.id}`, b.depth, p)
    .pl(EDGE)
    .py(padOf(b))
    .child(
      div()
        .id(scopedId(`press ${b.id}`, p))
        .relative()
        .flex_none()
        .px(TEXT_PILL_PAD_X)
        .mx(-TEXT_PILL_PAD_X)
        .rounded(FILL_RADIUS)
        .when(!isInert, e =>
          e
            .accessibility_label(b.text)
            .active(s => s.bg(pressedFillOf(t)))
            .on_click((e, cx) => {
              const isSecondClick = e.click_count > 1
              if (isSecondClick) return
              p.select(b.header, cx)
              p.open(b.opens, cx)
            }),
        )
        .child(words('words', t.muted))
        .child(
          div()
            .id(scopedId(`bright ${b.id}`, p))
            .absolute()
            .top(0)
            .left(0)
            .size_full()
            .px(TEXT_PILL_PAD_X)
            .opacity(0)
            .when(!isInert, e => e.hover(s => s.opacity(1)))
            .child(words('bright words', t.foreground)),
        ),
    )
}
