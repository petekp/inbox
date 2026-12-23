import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import { QUESTION_MARK, TASK_MARK } from '../../core/view/help'
import {
  CARD_PAD_PT,
  CARD_RADIUS_PT,
  CARD_TILE_OUTDENT_PT,
  CARD_TILE_PT,
  MIN_TEXT_COLUMN_PT,
  SPACE_UNIT,
} from '../../core/view/layout'
import { LEAVE_FADE_MS } from '../../core/view/row-motion'
import type { CardBlock } from './card-block'
import { turnedChevronEl } from './paint-chevron'
import { fadeEl, markEl, nestedEl } from './paint-parts'
import { partsOf } from './paint-status-line'
import {
  EDGE,
  FILL_INSET,
  FILL_RADIUS,
  HEAD_LINE,
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  MARK_W,
  SMALL_GAP,
  CONTROL_GAP,
  cardColorsOf,
  pressedFillOf,
  scopedId,
  supportingOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** The height of the name's line, which the tile, the counts and the way in center on. */
const NAME_H = 6 * SPACE_UNIT
const DOT_PX = 6
/** The room the counts and "Open page" take beside a name. */
const NAME_ASIDE_W = 40 * SPACE_UNIT

type Fading = (part: string, isShown: boolean, el: Element) => Element

const layerEl = (): Element => div().absolute().top(0).left(0).size_full().rounded(CARD_RADIUS_PT)

/** The tile that starts a header: the way its card folds, or a dot for a card with nothing to fold. */
function tileEl(b: CardBlock, t: Theme, fading: Fading): Element {
  const { tile, tileMark } = cardColorsOf(t)
  const isDot = b.toggle === null
  const centered = (el: Element) =>
    h_flex().absolute().top(0).left(0).size_full().items_center().justify_center().child(el)
  const dotEl = (color: Color) =>
    div()
      .w(DOT_PX)
      .h(DOT_PX)
      .rounded(DOT_PX / 2)
      .bg(color)

  return h_flex()
    .w(MARK_W)
    .h(NAME_H)
    .flex_none()
    .items_center()
    .child(
      div()
        .relative()
        .ml(-CARD_TILE_OUTDENT_PT)
        .w(CARD_TILE_PT)
        .h(CARD_TILE_PT)
        .child(fading('clear dot', b.isClear, centered(dotEl(t.muted))))
        .child(
          fading(
            'tile',
            !b.isClear,
            div()
              .absolute()
              .top(0)
              .left(0)
              .size_full()
              .rounded(FILL_RADIUS)
              .bg(tile)
              .child(fading('dot', isDot, centered(dotEl(tileMark))))
              .child(fading('fold', !isDot && b.isOpen, centered(turnedChevronEl('up', tileMark))))
              .child(fading('unfold', !isDot && !b.isOpen, centered(turnedChevronEl('down', tileMark)))),
          ),
        ),
    )
}

/**
 * What waits in the card, each kind with its mark. An open card hides the counts and keeps their room, so its name never
 * wraps anew.
 */
function countsEls(b: CardBlock, p: Paint, fading: Fading): Element[] {
  const items = [
    { part: 'questions', mark: QUESTION_MARK, count: b.counts.questions },
    { part: 'tasks', mark: TASK_MARK, count: b.counts.tasks },
  ]

  return items.flatMap(({ part, mark, count }) => {
    if (count === 0) return []
    const markBox = div()
      .w(DOT_PX * 2)
      .overflow_hidden()
      .child(markEl({ text: mark.mark, tone: mark.tone, isRunning: false }, p.t))

    return [
      fading(part, !b.isOpen, h_flex().flex_none().items_center().gap(SMALL_GAP).child(markBox).child(`${count}`)),
    ]
  })
}

/** The way to the coordinator's page, outlined under the pointer and after the person came back from that page. */
function pageButtonEl(b: CardBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const isLeft = p.leftKey === b.opens
  const supporting = supportingOf(t, b.isClear ? t.background : cardColorsOf(t).fill)

  return h_flex()
    .id(scopedId(`page of ${b.id}`, p))
    .flex_none()
    .h(NAME_H)
    .px(SMALL_GAP)
    .mr(-SMALL_GAP - 1)
    .gap(SMALL_GAP)
    .items_center()
    .rounded(FILL_RADIUS)
    .border_1()
    .border_color(isLeft ? t.input : '#00000000')
    .text_color(isLeft ? t.foreground : supporting)
    .accessibility_label(`${SESSION_CARD_COPY.openPage}: ${b.name}`)
    .when(!isInert, e =>
      e
        .hover(s => s.border_color(t.input).text_color(t.foreground))
        .active(s => s.border_color(t.input).text_color(t.foreground).bg(pressedFillOf(t)))
        .on_click((_e, cx) => {
          cx.stop_propagation()
          p.open(b.opens, cx)
        }),
    )
    .child(SESSION_CARD_COPY.openPage)
    .child(turnedChevronEl('right', supporting))
}

/**
 * A coordinator's header on All: its fill, or an outline while nothing in the card waits, its tile, its name and
 * sentence, what waits, and the way to its page. The fill and the outline are layers that fade, since GPUI fades an
 * opacity and sets a color at once. A press anywhere else on the header folds or opens the card.
 */
export function cardEl(b: CardBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { toggle } = b
  const { fill } = cardColorsOf(t)
  const { partEl } = partsOf('card', b.id, null, p)
  const fading: Fading = (part, isShown, el) => {
    const name = `card ${part} ${b.id}`
    return fadeEl(el.id(scopedId(name, p)), name, isShown ? 1 : 0, { duration: LEAVE_FADE_MS }, p)
  }
  const isFoldable = toggle !== null && !isInert
  const press = layerEl()
    .id(scopedId(`press ${b.id}`, p))
    .when(isFoldable, e =>
      e
        .accessibility_label(`${toggle?.label}: ${b.name}`)
        .hover(s => s.bg(t.hover))
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => (toggle ? p.press(toggle, cx, e.modifiers.alt) : undefined)),
    )
  const counts = countsEls(b, p, fading)
  const aside = [
    ...(b.note === null ? [] : [div().flex_none().text_color(t.muted).child(b.note)]),
    ...(counts.length === 0 ? [] : [partEl('mark', h_flex().flex_none().gap(CONTROL_GAP).children(counts))]),
  ]
  const textRoom = p.rowTextRoom - b.depth * p.step
  const isAsideUnder = textRoom < NAME_ASIDE_W + MIN_TEXT_COLUMN_PT
  const name = partEl(
    'name',
    div()
      .min_w(0)
      .flex_shrink_1()
      .whitespace_normal()
      .font_semibold()
      .text_size(HEAD_TEXT)
      .line_height(HEAD_LINE)
      .child(b.name),
  )
  const asideEl = (els: Element[]) => h_flex().h(NAME_H).flex_none().items_center().gap(INSET).children(els)
  const page = pageButtonEl(b, p, isInert)
  const sentence = partEl(
    'under',
    v_flex().children(
      b.sentence === null
        ? []
        : [
            div()
              .whitespace_normal()
              .text_color(b.isClear ? t.muted : supportingOf(t, fill))
              .child(b.sentence),
          ],
    ),
  )
  const text = v_flex()
    .flex_1()
    .min_w(0)
    .child(
      h_flex()
        .items_start()
        .child(name)
        .when(!isAsideUnder, e =>
          e
            .children(aside.length === 0 ? [] : [asideEl(aside).ml(INSET)])
            .child(div().flex_1().min_w(INSET))
            .child(page),
        ),
    )
    .child(sentence)
    .when(isAsideUnder, e => e.child(h_flex().child(asideEl(aside)).child(div().flex_1()).child(page)))

  return nestedEl(div(), `indent ${b.id}`, b.depth, p)
    .pl(FILL_INSET)
    .child(
      h_flex()
        .relative()
        .mr(FILL_INSET - EDGE)
        .items_start()
        .p(CARD_PAD_PT)
        .line_height(`${LINE_HEIGHT}px`)
        .child(fading('outline', b.isClear, layerEl().border_1().border_color(t.border)))
        .child(fading('fill', !b.isClear, layerEl().bg(fill)))
        .child(press)
        .child(tileEl(b, t, fading))
        .child(text),
    )
}
