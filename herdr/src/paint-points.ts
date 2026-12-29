import { div, image } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { foldOf } from './fold-all'
import { responseArrowEl } from './paint-chevron'
import { FILL_PAD } from './paint-frame'
import { buttonEl, lineEl } from './paint-parts'
import { styledTextEl } from './paint-text'
import {
  CONTROL_GAP,
  EDGE,
  FILL_RADIUS,
  HEAD_LINE,
  HEAD_TEXT,
  MARK_W,
  SMALL_GAP,
  colorOf,
  pressedFillOf,
  supportingOf,
} from './paint-theme'
import type { Paint } from './paint-theme'
import type { PointBlock, PointButton, PointCommentBlock, PointsEndBlock, PointsTitleBlock } from './points-block'

/** The narrowest text column a picture stands beside. Under it, the picture goes under the words. */
const BESIDE_MIN_ROOM = 376
const BESIDE_WIDTH = { shut: 132, enlarged: 272 }
const UNDER_WIDTH = 168
/** A tall picture is drawn narrower until it is enlarged, so the comment stays near its button. */
const SHUT_MAX_HEIGHT = 132
/** A picture taller than this many times its width is cut at the bottom. Its button opens the whole of it. */
const MAX_HEIGHT_SHARE = 2.2
/** The shape held for a picture whose size is not known. */
const UNKNOWN_SIZE = { width: 4, height: 3 }
/** An OK keeps its width as its ✓ comes and goes. */
const OK_MIN_W = 64

const isBeside = (p: Paint) => p.rowTextRoom >= BESIDE_MIN_ROOM

/**
 * The size the picture takes at once in the layout, so the words beside it wrap once. Its frame springs to it. `whole`
 * is the picture's height with nothing cut.
 */
function pictureBox({ size, isEnlarged }: NonNullable<PointBlock['picture']>, p: Paint) {
  const { width, height } = size ?? UNKNOWN_SIZE
  const beside = isEnlarged ? BESIDE_WIDTH.enlarged : BESIDE_WIDTH.shut
  const under = isEnlarged ? p.rowTextRoom : Math.min(UNDER_WIDTH, p.rowTextRoom)
  const heightShare = Math.min(height / width, MAX_HEIGHT_SHARE)
  const widest = isBeside(p) ? beside : under
  const w = isEnlarged ? widest : Math.min(widest, Math.round(SHUT_MAX_HEIGHT / heightShare))

  return { w, whole: Math.round((w * height) / width), h: Math.round(w * heightShare) }
}

function pictureEl(id: string, picture: NonNullable<PointBlock['picture']>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { path, turn } = picture
  const { w, h, whole } = pictureBox(picture, p)
  const frame = div()
    .id(`frame ${id}`)
    .absolute()
    .top(0)
    .w(w)
    .h(h)
    .spring('width', HEIGHT_SPRING)
    .spring('height', HEIGHT_SPRING)
    .overflow_hidden()
    .rounded(FILL_RADIUS)
    .accessibility_label(turn.label)
    .when(path === null, e => e.bg(t.hover))
    .when(path !== null, e =>
      e.child(
        div()
          .id(`whole ${id}`)
          .w_full()
          .h(whole)
          .spring('height', HEIGHT_SPRING)
          .child(
            image(path ?? '')
              .w_full()
              .h_full()
              .rounded(FILL_RADIUS),
          ),
      ),
    )
    .when(!isInert && path !== null, e =>
      e
        .hover(s => s.opacity(0.9))
        .on_click((e, cx) => {
          if (p.takesClick(e, foldOf(turn.does))) p.press(turn, cx)
        }),
    )

  return div()
    .relative()
    .flex_none()
    .w(w)
    .h(h)
    .child(isBeside(p) ? frame.right(0) : frame.left(0))
}

function pointButtonEl(b: PointButton, p: Paint, isInert: boolean): Element {
  const { t } = p
  const green = colorOf(t, 'success')
  const el = buttonEl(b, p, isInert)
  if (b.shows === 'openField') return el.bg(pressedFillOf(t)).text_color(t.foreground)
  const pill = b.emphasis === 'normal' ? el.min_w(OK_MIN_W) : el
  if (b.shows === null) return pill
  const shown = pill.text_color(green)

  return b.shows === 'ok' ? shown.border_color(green) : shown
}

const buttonLineEl = () => h_flex().flex_wrap().items_center().gap(CONTROL_GAP)

function pointEl(b: PointBlock, p: Paint, isInert: boolean): Element {
  const { t, mono } = p
  const text = b.words ? styledTextEl(b.words, supportingOf(t), mono, t) : lineEl(b.text, supportingOf(t), 0)
  const words = v_flex()
    .min_w(0)
    .child(div().whitespace_normal().font_semibold().child(b.name))
    .when(b.text !== '', e => e.child(text))
    .when(b.change !== null, e => e.child(lineEl(b.change ?? '', t.muted, 0).pt(SMALL_GAP)))
    .when(b.noPicture !== null, e => e.child(lineEl(b.noPicture ?? '', t.muted, 0).pt(SMALL_GAP)))
  const { feedback } = b
  const buttons = buttonLineEl()
    .pt(CONTROL_GAP)
    .children(b.buttons.map(x => pointButtonEl(x, p, isInert)))
    .when(feedback !== null, e =>
      e.child(
        div()
          .min_w(0)
          .whitespace_normal()
          .text_color(colorOf(t, feedback?.tone ?? null))
          .child(feedback?.text ?? ''),
      ),
    )
  const picture = b.picture && pictureEl(b.id, b.picture, p, isInert)
  const isSplit = picture !== null && isBeside(p)
  const column = v_flex()
    .flex_1()
    .min_w(0)
    .child(words)
    .when(picture !== null && !isSplit, e =>
      e.child(
        div()
          .pt(CONTROL_GAP)
          .child(picture ?? div()),
      ),
    )
    .child(buttons)

  return h_flex()
    .items_start()
    .pl(p.edge)
    .pr(p.edge)
    .child(
      div()
        .flex_none()
        .w(MARK_W)
        .text_color(t.muted)
        .font_weight(500)
        .child(b.number === null ? '' : `${b.number}`),
    )
    .child(column)
    .when(isSplit, e =>
      e.child(
        div()
          .flex_none()
          .pl(EDGE)
          .child(picture ?? div()),
      ),
    )
}

function commentEl(b: PointCommentBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const color = b.isSent ? t.muted : t.foreground
  const line = h_flex()
    .id(`press ${b.id}`)
    .min_w(0)
    .items_start()
    .px(FILL_PAD)
    .mx(-FILL_PAD)
    .rounded(FILL_RADIUS)
    .accessibility_label(b.opensField.label)
    .when(!isInert, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => {
          if (p.takesClick(e, null)) p.press(b.opensField, cx)
        }),
    )
    .child(responseArrowEl(color))
    .child(div().min_w(0).whitespace_normal().text_color(color).child(b.text))

  return h_flex()
    .items_start()
    .pl(p.edge + MARK_W)
    .pr(p.edge)
    .child(line)
}

const titleEl = (b: PointsTitleBlock, p: Paint): Element =>
  div()
    .pl(p.edge)
    .pr(p.edge)
    .whitespace_normal()
    .text_size(HEAD_TEXT)
    .line_height(HEAD_LINE)
    .font_semibold()
    .child(b.text)

const endEl = (b: PointsEndBlock, p: Paint, isInert: boolean): Element =>
  buttonLineEl()
    .pl(p.edge + MARK_W)
    .pr(p.edge)
    .children(b.buttons.map(x => buttonEl(x, p, isInert)))
    .when(b.note !== null, e =>
      e.child(
        div()
          .min_w(0)
          .whitespace_normal()
          .text_color(colorOf(p.t, 'error'))
          .child(b.note ?? ''),
      ),
    )

/** A block of the page of a question's points. */
export function pointsEl(
  b: PointBlock | PointCommentBlock | PointsTitleBlock | PointsEndBlock,
  p: Paint,
  isInert: boolean,
): Element {
  if (b.kind === 'point') return pointEl(b, p, isInert)
  if (b.kind === 'pointComment') return commentEl(b, p, isInert)

  return b.kind === 'pointsTitle' ? titleEl(b, p) : endEl(b, p, isInert)
}
