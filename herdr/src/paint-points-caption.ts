import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { responseArrowEl } from './paint-chevron'
import { edgeFade } from './paint-chrome'
import { colorOf, flatten, supportingOf } from './paint-theme'
import type { Theme } from './paint-theme'
import type { CaptionLine } from './points-caption'
import { BAND_EDGE } from './points-layout'
import type { PointsLayout } from './points-layout'

type CaptionBox = {
  /** Names what the words are of. New words start at their top. */
  key: string
  number: number | null
  /** The point's name, or null where it fills the window. */
  name: string | null
  lines: CaptionLine[]
  /** The height all the words take, or null before Herdr told it. */
  height: number | null
  layout: PointsLayout
  t: Theme
  /** Hears the height all the words take. */
  measured: (size: { width: number; height: number }, cx: Context) => void
}

const PAD_Y = 4
/** How far a height that Herdr reports at a zoom can be off, in points. */
const ZOOM_SLACK = 0.5
/** How much of the lower edge fades while the words are longer than their room. The end of the words scrolls clear of it. */
const FADE_H = 18

function lineEl(line: CaptionLine, t: Theme): Element {
  const color =
    line.tone === 'changed' ? colorOf(t, 'needsYou') : line.tone === 'error' ? colorOf(t, 'error') : supportingOf(t)
  const words = div().text_color(color).whitespace_normal().child(line.text)

  return line.isComment ? h_flex().items_start().child(responseArrowEl(color)).child(words.flex_1().min_w(0)) : words
}

/** The point's number, name and words, at the band's left. Longer words scroll in the same room. */
export function pointsCaptionEl({ key, number, name, lines, height, layout, t, measured }: CaptionBox): Element {
  const { width, bottom, height: room } = layout.caption
  const isLonger = height !== null && height > room + ZOOM_SLACK
  const paper = flatten(t.background, t.background)
  const words = v_flex()
    .id('points words')
    .w_full()
    .flex_none()
    .min_h(room)
    .justify_center()
    .pl(BAND_EDGE)
    .pr(8)
    .pt(PAD_Y)
    .pb(isLonger ? FADE_H : PAD_Y)
    .text_size(14)
    .line_height('20px')
    .when(name !== null, e =>
      e.child(
        h_flex()
          .items_start()
          .gap(9)
          .pb(2)
          .text_size(16)
          .line_height('22px')
          .when(number !== null, n => n.child(div().flex_none().text_color(t.muted).child(String(number))))
          .child(
            div()
              .min_w(0)
              .font_weight(600)
              .text_color(t.foreground)
              .whitespace_normal()
              .child(name ?? ''),
          ),
      ),
    )
    .children(lines.map(l => lineEl(l, t)))
    .on_size_change(measured)

  return div()
    .id('points caption')
    .absolute()
    .left(0)
    .bottom(bottom)
    .w(width + BAND_EDGE)
    .h(room)
    .overflow_hidden()
    .bg(paper)
    .child(v_flex().id(`points words ${key}`).size_full().overflow_y_scroll().child(words))
    .when(isLonger, e =>
      e.child(edgeFade(t.background, false).id('points words fade').absolute().left(0).right(0).bottom(0).h(FADE_H)),
    )
}
