import { div } from 'gpui-kit'
import type { ClickEvent, Color, Context, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { MIN_TEXT_COLUMN_PT, NAME_PAD_X_PT, NAME_TO_SENTENCE_PT } from '../../core/view/layout'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import { isCardName } from './card-block'
import type { CardBlock, CardMoreBlock } from './card-block'
import type { Block } from './blocks'
import { PAGE_ARROW_W, pageArrowEl } from './paint-chevron'
import { fillOf, hoverOf } from './paint-frame'
import { firstLineAt, padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { pressLayers } from './paint-press-layers'
import { partsOf } from './paint-status-line'
import {
  FILL_RADIUS,
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  MARK_W,
  SEP,
  SMALL_GAP,
  faintOf,
  pressedFillOf,
  pressedOverOf,
  scopedId,
  supportingOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'

const CARD_NAME_TEXT = 17
const CARD_NAME_LINE = 24

/** What a press on the header does, with all a one-line header says, since a narrow pane cuts it. */
const pressLabelOf = (b: CardBlock): string =>
  `${SESSION_CARD_COPY.open}: ${[b.name, ...(b.isOneLine ? [b.note, b.origin, b.sentence] : [])].filter(text => text !== null).join(', ')}`

const noteEls = (b: CardBlock, t: Theme): Element[] =>
  b.note === null ? [] : [div().flex_none().ml(INSET).text_color(t.muted).child(b.note)]

/** The machine it runs on or the parent it lost, muted, which a narrow pane cuts. */
const originEls = (b: CardBlock, t: Theme): Element[] =>
  b.origin === null ? [] : [div().min_w(0).truncate().ml(INSET).text_color(t.muted).child(b.origin)]

/** The name of a coordinator inside another one's card, with a quiet › at the end of its line. */
function insideNameEl(b: CardBlock, p: Paint): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const name = div().min_w(0).flex_shrink_1().whitespace_normal().font_semibold().text_size(HEAD_TEXT).child(b.name)

  return h_flex()
    .items_start()
    .child(partEl('name', name))
    .children(originEls(b, t).map(origin => partEl('under', origin)))
    .children(noteEls(b, t).map(note => partEl('note', note)))
    .child(div().flex_1().min_w(INSET))
    .child(pageArrowEl(faintOf(t)))
}

/** A one-line header's name, cut before its note. */
const oneLineName = (b: CardBlock, color: Color): Element =>
  div().min_w(0).truncate().font_semibold().text_color(color).child(b.name)

/**
 * The name, then what the session does now, cut before the ›. A sentence with less than `MIN_TEXT_COLUMN_PT` wraps out of
 * the line's clipped box, so a narrow pane shows the name alone.
 */
function oneLineEl(b: CardBlock, p: Paint): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const does = [b.origin, b.sentence].filter(text => text !== null).join(SEP)
  const named = h_flex()
    .min_w(0)
    .max_w_full()
    .child(partEl('name', oneLineName(b, supportingOf(t))))
    .children(noteEls(b, t).map(note => partEl('note', note)))
  const sentence = partEl('under', div().flex_1().min_w(MIN_TEXT_COLUMN_PT).truncate().text_color(t.muted).child(does))

  return h_flex()
    .items_start()
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .h(LINE_HEIGHT)
        .overflow_hidden()
        .flex_wrap()
        .items_start()
        .gap_x(NAME_TO_SENTENCE_PT)
        .child(named)
        .child(sentence),
    )
    .child(pageArrowEl(faintOf(t)).ml(INSET))
}

/**
 * A session's name above its card, with its › right after it. The whole line opens the session's page, and the fill of a
 * hover, a press or the cursor hugs the name and the ›.
 */
function cardNameEl(b: CardBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const nameText = () => div().min_w(0).whitespace_normal().child(b.name)
  const hug = (name: Element, arrow: Color) =>
    h_flex()
      .min_w(0)
      .items_start()
      .gap(NAME_PAD_X_PT)
      .px(NAME_PAD_X_PT)
      .py(padOf(b))
      .rounded(FILL_RADIUS)
      .font_semibold()
      .text_size(CARD_NAME_TEXT)
      .line_height(`${CARD_NAME_LINE}px`)
      .child(name)
      .child(h_flex().flex_none().h(CARD_NAME_LINE).items_center().child(pageArrowEl(arrow)))
  const asides = () =>
    [...originEls(b, t).map(origin => partEl('under', origin)), ...noteEls(b, t).map(note => partEl('note', note))].map(
      aside => aside.py(padOf(b)).line_height(`${CARD_NAME_LINE}px`),
    )
  const line = () =>
    h_flex()
      .items_start()
      .pl(p.edge - NAME_PAD_X_PT)
      .pr(p.edge)
  const layer = (name: string) =>
    div()
      .id(scopedId(`${name} ${b.id}`, p))
      .absolute()
      .top(0)
      .bottom(0)
      .left(0)
      .right(0)
  const open = (e: ClickEvent, cx: Context) => {
    cx.stop_propagation()
    const isSecondClick = e.click_count > 1
    if (!isSecondClick) p.open(b.opens, cx, b.id)
  }
  const press = layer('press').when(!isInert, e => e.accessibility_label(pressLabelOf(b)).on_click(open))
  const bright = layer('bright')
    .opacity(b.isSelected ? 1 : 0)
    .when(!isInert, e => e.hover(s => s.opacity(1)))
    .child(
      line()
        .child(
          hug(partsOf('bright', b.id, null, p).partEl('name', nameText()), t.foreground)
            .id(scopedId(`name fill ${b.id}`, p))
            .bg(b.isSelected ? t.selected : hoverOf(p))
            .when(!isInert, e =>
              e.active(s => s.bg(b.isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t))).on_click(open),
            ),
        )
        .children(asides().map(aside => aside.opacity(0))),
    )

  return div()
    .relative()
    .child(press)
    .child(
      line()
        .child(hug(partEl('name', nameText()), faintOf(t)))
        .children(asides()),
    )
    .child(bright)
}

/**
 * A session's name on All, above its card or inside another one's, where it is a row of that card. A hover brightens
 * the ›, and a one-line header's name with it.
 */
export function cardEl(b: CardBlock & Block, p: Paint, isInert: boolean): Element {
  if (isCardName(b)) return cardNameEl(b, p, isInert)
  const { t } = p
  const fill = fillOf(b, p)
  const press = {
    b,
    label: pressLabelOf(b),
    press: (cx: Context) => p.open(b.opens, cx, b.id),
    isSelected: b.isSelected,
  }
  const brightArrow = pageArrowEl(t.foreground).right(p.edge - fill.right)
  const brightEdge = { ...p, edge: p.edge - fill.right + PAGE_ARROW_W + INSET }
  const brightName = div()
    .left(0)
    .right(0)
    .child(
      nestedEl(h_flex(), `bright indent ${b.id}`, b.depth, brightEdge)
        .pl(p.edge - fill.left)
        .child(partsOf('bright', b.id, null, p).partEl('name', oneLineName(b, t.foreground)))
        .children(noteEls(b, t).map(note => note.opacity(0))),
    )
  const layers = pressLayers(press, b.isOneLine ? [brightName, brightArrow] : [brightArrow], p, isInert)

  return div()
    .relative()
    .line_height(`${LINE_HEIGHT}px`)
    .child(layers.under)
    .child(
      nestedEl(v_flex(), `indent ${b.id}`, b.depth, p)
        .pl(p.edge)
        .pt(firstLineAt(b))
        .pb(padOf(b))
        .child(b.isOneLine ? oneLineEl(b, p) : insideNameEl(b, p)),
    )
    .child(layers.over)
}

/** The line that ends a card's rows and opens the page the rest are on. With no connector to it, it starts where the rows' text does. */
export function cardMoreEl(b: CardMoreBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const left = p.edge + (b.tree.length === 0 ? MARK_W : 0)
  const words = (color: Color) => h_flex().gap(SMALL_GAP).text_color(color).child(b.text).child(pageArrowEl(color))
  const press = { b, label: b.text, press: (cx: Context) => p.open(b.opens, cx, b.header), isSelected: false }
  const brightWords = words(t.foreground).left(left + b.depth * p.step - fillOf(b, p).left)
  const layers = pressLayers(press, [brightWords], p, isInert)

  return div()
    .relative()
    .child(layers.under)
    .child(nestedEl(h_flex(), `indent ${b.id}`, b.depth, p).pl(left).py(padOf(b)).child(words(t.muted)))
    .child(layers.over)
}
