import { PathBuilder, div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { RESPONSE_ICON_PT, RESPONSE_LEAD_PT, SPACE_UNIT } from '../../core/view/layout'
import { RESPONSE_ARROW, RESPONSE_NAME } from '../../core/view/response'
import { LINE_HEIGHT, SMALL_GAP, faintOf } from './paint-theme'
import type { Theme } from './paint-theme'
import type { TextLevel } from '../../core/view/status-page-parts'

const SIZE_PX = 12
const STROKE_PX = 1
const GRID = 24

/** The Codex tab's chevron icon: its 24-unit path (`m9 18 6-6-6-6`, and `m6 9 6 6 6-6` turned down), stroke 2 units wide. */
const CORNERS = {
  folded: [
    [9, 18],
    [15, 12],
    [9, 6],
  ],
  open: [
    [6, 9],
    [12, 15],
    [18, 9],
  ],
} as const

const pathOf = (isOpen: boolean) => {
  const [first, ...rest] = CORNERS[isOpen ? 'open' : 'folded'].map(
    ([x, y]) => [`${(x / GRID) * 100}%`, `${(y / GRID) * 100}%`] as const,
  )
  const path = PathBuilder.stroke(STROKE_PX).move_to(first![0], first![1])

  return rest.reduce((p, [x, y]) => p.line_to(x, y), path).build()
}

const FOLDED_PATH = pathOf(false)
const OPEN_PATH = pathOf(true)

/**
 * A fold's chevron, drawn from the same path as the Codex tab's icon, in `color`. When `isLive`, hovering it draws a
 * second copy in the foreground color over it, since the kit styles an element only on its own hover.
 */
function chevronEl(isOpen: boolean, t: Theme, isLive: boolean, color: Theme['muted']): Element {
  const path = isOpen ? OPEN_PATH : FOLDED_PATH
  const shape = (c: Theme['muted']) => window.paint_path(path, c).absolute().top(0).left(0).size(`${SIZE_PX}px`)

  return div()
    .relative()
    .flex_none()
    .w(SIZE_PX)
    .h(SIZE_PX)
    .child(shape(color))
    .when(isLive, e =>
      e.child(
        div()
          .absolute()
          .top(0)
          .left(0)
          .w(SIZE_PX)
          .h(SIZE_PX)
          .opacity(0)
          .hover(x => x.opacity(1))
          .child(shape(t.foreground)),
      ),
    )
}

/**
 * A fold's chevron at the end of its line, after a gap, with the count of the rows it hides while folded, both at
 * `level`. The count's `fade` fades it as it goes or comes back, and `chevronFade` fades the chevron as its fold goes.
 */
export function foldChevronEl(
  t: Theme,
  fold: {
    isOpen: boolean
    isLive: boolean
    level: TextLevel
    count?: { id: string; value: number; fade: (el: Element) => Element }
    chevronFade?: (el: Element) => Element
  },
): Element {
  const color = fold.level === 'faint' ? faintOf(t) : t.muted

  return h_flex()
    .flex_none()
    .items_center()
    .h(LINE_HEIGHT)
    .ml(SMALL_GAP)
    .text_color(color)
    .child((fold.chevronFade ?? (el => el))(chevronEl(fold.isOpen, t, fold.isLive, color)))
    .children(
      fold.count === undefined
        ? []
        : [
            fold.count.fade(
              div()
                // A hover text color takes effect only on an element with an id.
                .id(fold.count.id)
                .ml(SMALL_GAP)
                .child(`${fold.count.value}`)
                .when(fold.isLive, c => c.hover(x => x.text_color(t.foreground))),
            ),
          ],
    )
}

const pct = (at: number): `${number}%` => `${(at / RESPONSE_ICON_PT) * 100}%`
const { stem, head } = RESPONSE_ARROW
const RESPONSE_PATH = PathBuilder.stroke(RESPONSE_ARROW.stroke)
  .move_to(pct(stem.from[0]), pct(stem.from[1]))
  .line_to(pct(stem.to[0]), pct(stem.to[1]))
  .curve_to(pct(stem.corner[0]), pct(stem.corner[1]), pct(stem.control[0]), pct(stem.control[1]))
  .line_to(pct(stem.tip[0]), pct(stem.tip[1]))
  .move_to(pct(head.from[0]), pct(head.from[1]))
  .line_to(pct(head.tip[0]), pct(head.tip[1]))
  .line_to(pct(head.to[0]), pct(head.to[1]))
  .build()

/** The arrow before what the person sent, with the space after it, on the first line of its text. */
export const responseArrowEl = (color: Color): Element =>
  h_flex()
    .flex_none()
    .w(RESPONSE_LEAD_PT)
    .h(LINE_HEIGHT)
    .items_center()
    .accessibility_label(RESPONSE_NAME)
    .child(window.paint_path(RESPONSE_PATH, color).w(RESPONSE_ICON_PT).h(RESPONSE_ICON_PT))

/** The › is as wide as its line, so it ends where the ages under it do. */
export const PAGE_ARROW_W = SPACE_UNIT
const PAGE_ARROW_H = 3 * SPACE_UNIT
const PAGE_ARROW_PATH = PathBuilder.stroke(1)
  .move_to('12.5%', '25%')
  .line_to('87.5%', '50%')
  .line_to('12.5%', '75%')
  .build()

/** The › that says a press opens a page or goes to a terminal, on a line of text. */
export const pageArrowEl = (color: Color): Element =>
  h_flex()
    .flex_none()
    .w(PAGE_ARROW_W)
    .h(LINE_HEIGHT)
    .items_center()
    .child(window.paint_path(PAGE_ARROW_PATH, color).w(PAGE_ARROW_W).h(PAGE_ARROW_H))

const TERMINAL_ARROW = 2 * SPACE_UNIT
const TERMINAL_ARROW_PATH = PathBuilder.stroke(STROKE_PX)
  .move_to('12.5%', '87.5%')
  .line_to('87.5%', '12.5%')
  .move_to('25%', '12.5%')
  .line_to('87.5%', '12.5%')
  .line_to('87.5%', '75%')
  .build()

/** The ↗ after the name of a session whose terminal a press goes to. */
export const terminalArrowEl = (color: Color): Element =>
  window.paint_path(TERMINAL_ARROW_PATH, color).flex_none().w(TERMINAL_ARROW).h(TERMINAL_ARROW)
