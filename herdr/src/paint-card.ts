import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { SessionKey } from '../../core/domain/session-tree'
import { MIN_TEXT_COLUMN_PT, NAME_TO_SENTENCE_PT } from '../../core/view/layout'
import { SESSION_CARD_COPY } from '../../core/view/scoped-cards'
import type { CardBlock, CardMoreBlock } from './card-block'
import type { Block } from './blocks'
import { PAGE_ARROW_W, pageArrowEl } from './paint-chevron'
import { fillOf } from './paint-frame'
import { firstLineAt, padOf } from './paint-gaps'
import { nestedEl } from './paint-parts'
import { partsOf } from './paint-status-line'
import {
  HEAD_TEXT,
  INSET,
  LINE_HEIGHT,
  SEP,
  SMALL_GAP,
  TEXT,
  faintOf,
  pressedFillOf,
  pressedOverOf,
  scopedId,
  supportingOf,
} from './paint-theme'
import type { Paint, Theme } from './paint-theme'

const SESSION_NAME_TEXT = 14
type Pressable = { b: Block; label: string; opens: SessionKey; header: string; isSelected: boolean }

/**
 * The layers that make all of `b` one press, which opens a session's page: the fill of a hover or press, under what the
 * block draws, and `bright`, a copy of its quiet part in the text color, over it. The copy fades in on hover, since the
 * kit styles an element only on its own hover.
 */
function pressLayers(
  { b, label, opens, header, isSelected }: Pressable,
  bright: Element[],
  p: Paint,
  isInert: boolean,
): { under: Element; over: Element } {
  const { t } = p
  const fill = fillOf(b, p)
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
    .children(bright.map(e => e.absolute().top(firstLineAt(b) - fill.top)))

  return { under, over }
}

/** What a press on the header does, with all a one-line header says, since a narrow pane cuts it. */
const pressLabelOf = (b: CardBlock): string =>
  `${SESSION_CARD_COPY.open}: ${[b.name, ...(b.isOneLine ? [b.note, b.origin, b.sentence] : [])].filter(text => text !== null).join(', ')}`

const nameSizeOf = (b: CardBlock & Block): number =>
  b.isInside ? TEXT : b.card?.isFramed ? HEAD_TEXT : SESSION_NAME_TEXT

const noteEls = (b: CardBlock, t: Theme): Element[] =>
  b.note === null ? [] : [div().flex_none().ml(INSET).text_color(t.muted).child(b.note)]

/** The name over what the session does now, with a quiet › at the end of the name's line. */
function twoLineEl(b: CardBlock & Block, p: Paint): Element {
  const { t } = p
  const { partEl } = partsOf('card', b.id, null, p)
  const name = div().min_w(0).flex_shrink_1().whitespace_normal().font_semibold().text_size(nameSizeOf(b)).child(b.name)
  const under = v_flex()
    .text_color(t.muted)
    .children([b.origin, b.sentence].filter(text => text !== null).map(text => div().whitespace_normal().child(text)))

  return v_flex()
    .child(
      h_flex()
        .items_start()
        .child(partEl('name', name))
        .children(noteEls(b, t).map(note => partEl('note', note)))
        .child(div().flex_1().min_w(INSET))
        .child(pageArrowEl(faintOf(t))),
    )
    .child(
      div()
        .pr(PAGE_ARROW_W + INSET)
        .child(partEl('under', under)),
    )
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
 * A session's header on All: its name, what it does now and a quiet ›. A hover brightens the ›, and a one-line header's
 * name with it.
 */
export function cardEl(b: CardBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const fill = fillOf(b, p)
  const press = { b, label: pressLabelOf(b), opens: b.opens, header: b.id, isSelected: b.isSelected }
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
        .child(b.isOneLine ? oneLineEl(b, p) : twoLineEl(b, p)),
    )
    .child(layers.over)
}

/** The line that ends a card's rows and opens the page the rest are on. */
export function cardMoreEl(b: CardMoreBlock & Block, p: Paint, isInert: boolean): Element {
  const { t } = p
  const words = (color: Color) => h_flex().gap(SMALL_GAP).text_color(color).child(b.text).child(pageArrowEl(color))
  const press = { b, label: b.text, opens: b.opens, header: b.header, isSelected: false }
  const brightWords = words(t.foreground).left(p.edge + b.depth * p.step - fillOf(b, p).left)
  const { under: fill, over } = pressLayers(press, [brightWords], p, isInert)

  return div()
    .relative()
    .child(fill)
    .child(nestedEl(h_flex(), `indent ${b.id}`, b.depth, p).pl(p.edge).py(padOf(b)).child(words(t.muted)))
    .child(over)
}
