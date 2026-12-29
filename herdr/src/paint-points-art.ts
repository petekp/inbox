import { div, image } from 'gpui-kit'
import type { ClickEvent, Context, Element } from 'gpui-kit'
import { v_flex } from 'gpui-base'
import { contrastRatio } from '../../core/view/tones'
import { flatten } from './paint-theme'
import type { Theme } from './paint-theme'
import type { Color, Ink } from './paint-points-parts'
import { LAYER_FADE_MS } from './point-layers'
import type { Picture } from './point-pictures'
import { WORDS_LINE, fitIn, wordSizes } from './points-art'
import type { Art } from './points-art'
import { BAR_H } from './points-layout'
import type { PointsLayout } from './points-layout'

/** One picture or text of the stack that fills the window over the band. */
type ArtLayer = { art: Art; id: string; opacity: 0 | 1 }

export const LIGHT_INK: Color = '#ffffff'
export const DARK_INK: Color = '#16181d'
/** The share of the room's width that words set large take. */
const WORDS_WIDTH = 0.78

/** How far inside its picture the small copy ends, in points. Its shape is rounded, so it could stick out. */
const SMALL_INSET = 1

const isColor = (c: string | null): c is Color => c !== null && c.startsWith('#')

/** The color around `art`, which fills the window to its edges and shows behind the bar. */
const paperOf = (art: Art | null, t: Theme): Color => {
  const isWords = art?.is === 'words'
  if (isWords) return flatten(t.raised, t.background)
  const edge = art?.is === 'picture' ? art.picture.edge : null

  return isColor(edge) ? edge : flatten(t.background, t.background)
}

/** The bar's colors over `art`: the picture's own edge color, and light or dark text, whichever reads better on it. */
export function inkOver(art: Art | null, t: Theme): Ink {
  const paper = paperOf(art, t)

  return { paper, ink: contrastRatio(LIGHT_INK, paper) >= contrastRatio(DARK_INK, paper) ? LIGHT_INK : DARK_INK }
}

/** The picture, and until it is read its small copy in the same place, unless it is see-through. */
function pictureEl(key: string, { path, small, size, edge }: Picture, { art }: PointsLayout): Element {
  const room = div().absolute().left(0).top(BAR_H).w(art.width).h(art.height)
  if (size === null) return room.child(image(path).absolute().inset_0().size_full())
  const { width, height, isScrolled } = fitIn(size, art)
  const box = div()
    .relative()
    .flex_none()
    .w(width)
    .h(height)
    .when(edge !== null, e =>
      e.child(
        image(small)
          .absolute()
          .left(SMALL_INSET)
          .top(SMALL_INSET)
          .w(width - 2 * SMALL_INSET)
          .h(height - 2 * SMALL_INSET),
      ),
    )
    .child(image(path).absolute().left(0).top(0).w(width).h(height))
  if (isScrolled)
    return room.child(v_flex().id(`scroll ${key}`).size_full().overflow_y_scroll().items_center().child(box))

  return room.child(v_flex().size_full().items_center().justify_center().child(box))
}

function wordsEl(art: Extract<Art, { is: 'words' }>, { art: room }: PointsLayout, t: Theme): Element {
  const width = room.width * WORDS_WIDTH
  const sizes = wordSizes(art, { width, height: room.height })
  const { ink } = inkOver(art, t)
  const lineEl = (text: string, size: number, line: number) =>
    div()
      .w_full()
      .text_size(size)
      .line_height(`${Math.round(size * line)}px`)
      .whitespace_normal()
      .child(text)

  return div()
    .absolute()
    .left(0)
    .top(BAR_H)
    .w(room.width)
    .h(room.height)
    .child(
      v_flex()
        .id(`scroll ${art.key}`)
        .size_full()
        .overflow_y_scroll()
        .items_center()
        .child(
          v_flex()
            .flex_none()
            .w(width)
            .min_h(room.height)
            .justify_center()
            .gap(Math.round(sizes.text * 0.8))
            .text_color(ink)
            .when(art.number !== null, e =>
              e.child(lineEl(String(art.number), sizes.text, WORDS_LINE.text).text_color(t.muted)),
            )
            .child(lineEl(art.name, sizes.name, WORDS_LINE.name).font_weight(700))
            .when(art.text.trim() !== '', e => e.child(lineEl(art.text, sizes.text, WORDS_LINE.text).opacity(0.75)))
            .when(art.why !== null, e => e.child(lineEl(art.why ?? '', 14, 1.45).text_color(t.muted))),
        ),
    )
}

function innerEl(art: Art, layout: PointsLayout, t: Theme, isWaitTold: boolean): Element {
  if (art.is === 'picture') return pictureEl(art.key, art.picture, layout)
  if (art.is === 'words') return wordsEl(art, layout, t)

  return v_flex()
    .size_full()
    .items_center()
    .justify_center()
    .text_size(14)
    .text_color(t.muted)
    .when(isWaitTold, e => e.child('Getting the picture…'))
}

type ArtOf = {
  layers: readonly ArtLayer[]
  layout: PointsLayout
  t: Theme
  isAtOnce: boolean
  /** Whether a picture on its way has taken long enough to say so. */
  isWaitTold: boolean
  /** Opens what is behind the point on screen, or null when there is nothing. */
  open: ((e: ClickEvent, cx: Context) => void) | null
}

/** What fills the window over the band: each layer whole, one over the other, so a fade shows no gap between two. */
export function pointsArtEl({ layers, layout, t, isAtOnce, isWaitTold, open }: ArtOf): Element {
  const height = layout.height - layout.bandHeight

  return div()
    .id('points art')
    .absolute()
    .left(0)
    .top(0)
    .w(layout.width)
    .h(height)
    .overflow_hidden()
    .children(
      layers.map(({ art, id, opacity }) =>
        div()
          .id(`art ${id}`)
          .absolute()
          .left(0)
          .top(0)
          .w(layout.width)
          .h(height)
          .bg(paperOf(art, t))
          .opacity(opacity)
          .when(!isAtOnce, e => e.transition('opacity', LAYER_FADE_MS))
          .child(innerEl(art, layout, t, isWaitTold)),
      ),
    )
    .when(open !== null, e => e.on_click((event, cx) => open?.(event, cx)))
}
