import { PathBuilder, div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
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
  up: [
    [6, 15],
    [12, 9],
    [18, 15],
  ],
} as const

const pathOf = (corners: (typeof CORNERS)[keyof typeof CORNERS]) => {
  const [first, ...rest] = corners.map(([x, y]) => [`${(x / GRID) * 100}%`, `${(y / GRID) * 100}%`] as const)
  const path = PathBuilder.stroke(STROKE_PX).move_to(first![0], first![1])

  return rest.reduce((p, [x, y]) => p.line_to(x, y), path).build()
}

const FOLDED_PATH = pathOf(CORNERS.folded)
const OPEN_PATH = pathOf(CORNERS.open)
const TURNED_PATHS = { right: FOLDED_PATH, down: OPEN_PATH, up: pathOf(CORNERS.up) }

/** The fold chevron's shape alone, turned one way, in `color`. */
export const turnedChevronEl = (turn: keyof typeof TURNED_PATHS, color: Theme['muted']): Element =>
  div()
    .relative()
    .flex_none()
    .w(SIZE_PX)
    .h(SIZE_PX)
    .child(window.paint_path(TURNED_PATHS[turn], color).absolute().top(0).left(0).size(`${SIZE_PX}px`))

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
