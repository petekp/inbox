import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { responseArrowEl } from './paint-chevron'
import { colorOf, flatten, supportingOf } from './paint-theme'
import type { Theme } from './paint-theme'
import type { PointsActs } from './paint-points-parts'
import { CAPTION_LINE, CAPTION_LINES, CAPTION_TEXT, NAME_TEXT } from './points-caption'
import type { Caption, CaptionLine } from './points-caption'
import { BAND_EDGE } from './points-layout'
import type { PointsLayout } from './points-layout'

export type CaptionBox = {
  number: number | null
  /** The point's whole name, or null where it fills the window. */
  name: string | null
  caption: Caption
  /** Whether it shows all the words: open, or closing over them. */
  isWhole: boolean
  /** The height it takes, which it springs to, or null for the band's own. */
  height: number | null
  isAtOnce: boolean
  layout: PointsLayout
  t: Theme
  acts: PointsActs
  /** Hears the height of all the words. */
  measured: (size: { width: number; height: number }, cx: Context) => void
}

const PAD_Y = 16
/** The most of the window that all the words take. The rest scrolls. */
const MOST_SHARE = 0.6

function lineEl(line: CaptionLine, t: Theme, isOneLine: boolean): Element {
  const color =
    line.tone === 'changed' ? colorOf(t, 'needsYou') : line.tone === 'error' ? colorOf(t, 'error') : supportingOf(t)
  const words = div()
    .text_color(color)
    .when(isOneLine, e => e.truncate())
    .when(!isOneLine, e => e.whitespace_normal())
    .child(line.text)

  return line.isComment ? h_flex().items_start().child(responseArrowEl(color)).child(words.flex_1().min_w(0)) : words
}

/** The point's number, name and words, at the band's left. All of them open upward over the picture, which stays put. */
export function pointsCaptionEl(box: CaptionBox): Element {
  const { number, name, caption, isWhole, layout, t, acts, measured } = box
  const { width, bottom, height: bandHeight } = layout.caption
  const lines = isWhole ? caption.whole : caption.short
  const shown = isWhole ? name : caption.name
  const height = Math.min(Math.max(bandHeight, box.height ?? bandHeight), layout.height * MOST_SHARE)
  const words = v_flex()
    .id('points words')
    .w_full()
    .flex_none()
    .pl(BAND_EDGE)
    .pr(8)
    .py(PAD_Y)
    .text_size(CAPTION_TEXT)
    .line_height(`${CAPTION_LINE}px`)
    .when(name !== null, e =>
      e.child(
        h_flex()
          .items_start()
          .gap(9)
          .pb(2)
          .text_size(NAME_TEXT)
          .line_height('22px')
          .when(number !== null, n => n.child(div().flex_none().text_color(t.muted).child(String(number))))
          .child(
            div()
              .min_w(0)
              .font_weight(600)
              .text_color(t.foreground)
              .when(!isWhole, n => n.truncate())
              .when(isWhole, n => n.whitespace_normal())
              .child(shown ?? ''),
          ),
      ),
    )
    .children(lines.map(l => lineEl(l, t, !isWhole && lines.length > 1)))
    .when(isWhole, e => e.on_size_change(measured))
  const frame = div()
    .id('points caption')
    .absolute()
    .left(0)
    .bottom(bottom)
    .w(width + BAND_EDGE)
    .h(height)
    .when(!box.isAtOnce, e => e.spring('height', HEIGHT_SPRING))
    .bg(flatten(t.background, t.background))
    .rounded(isWhole ? 10 : 0)
    .overflow_hidden()
    .when(caption.isCut || isWhole, e =>
      e.accessibility_label(isWhole ? 'Show less' : 'Show all the words').on_click(acts.turnCaption),
    )

  return isWhole
    ? frame.child(v_flex().id('points words scroll').size_full().overflow_y_scroll().child(words))
    : frame.child(
        v_flex()
          .w_full()
          .h(PAD_Y * 2 + 24 + CAPTION_LINES * CAPTION_LINE)
          .max_h_full()
          .justify_center()
          .child(words),
      )
}
