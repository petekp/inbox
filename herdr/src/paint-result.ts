import { div, image } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { resultPictureFit } from '../../core/view/goal-result-view'
import { RESULT_BUTTON_INSET_PT, RESULT_BUTTON_RING_PT, RESULT_PICTURE_RADIUS_PT } from '../../core/view/layout'
import { ENTER_FADE_MS } from '../../core/view/row-motion'
import { lineInsetOf } from './paint-notes'
import { buttonEl, lineEl, nestedEl } from './paint-parts'
import { BUTTON_H, CONTROL_GAP, colorOf } from './paint-theme'
import type { Paint } from './paint-theme'
import type { ResultBlock } from './result-block'

const OUTLINE_PT = 1

/** The button over the picture, in a ring of the page's own color, which shows its edge on any picture. */
const cornerButtonEl = ({ buttons: [open] }: ResultBlock, p: Paint, isInert: boolean): Element =>
  div()
    .absolute()
    .right(RESULT_BUTTON_INSET_PT - RESULT_BUTTON_RING_PT)
    .bottom(RESULT_BUTTON_INSET_PT - RESULT_BUTTON_RING_PT)
    .p(RESULT_BUTTON_RING_PT)
    .rounded(BUTTON_H / 2 + RESULT_BUTTON_RING_PT)
    .shadow_md()
    .bg(p.t.background)
    .child(buttonEl(open, p, isInert, false, p.t.background))

/**
 * The whole picture in its own shape, inside its box's outline, which takes the press. Its box has the size it will fill
 * before its copy is there.
 */
function pictureEl(b: ResultBlock, drawn: NonNullable<ResultBlock['picture']>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const [open] = b.buttons
  const { box, picture } = resultPictureFit(drawn, p.rowTextRoom - 2 * OUTLINE_PT)
  const canPress = !isInert && !open.isOut
  const fillsBox = picture.width >= box.width && picture.height >= box.height
  const art = div()
    .id(`result art ${drawn.path} ${b.givenAt}`)
    .w(picture.width)
    .h(picture.height)
    .opacity(drawn.copy === null ? 0 : 1)
    .transition('opacity', ENTER_FADE_MS)
    .children(
      drawn.copy === null
        ? []
        : [
            image(drawn.copy)
              .size_full()
              .rounded(fillsBox ? RESULT_PICTURE_RADIUS_PT - OUTLINE_PT : 0),
          ],
    )

  return div()
    .id(`result ${b.id}`)
    .relative()
    .flex_none()
    .w(box.width + 2 * OUTLINE_PT)
    .h(box.height + 2 * OUTLINE_PT)
    .overflow_hidden()
    .rounded(RESULT_PICTURE_RADIUS_PT)
    .border_1()
    .border_color(t.input)
    .bg(t.raised)
    .accessibility_label(open.label)
    .when(canPress, e =>
      e
        .hover(s => s.border_color(t.muted))
        .active(s => s.border_color(t.foreground))
        .on_click((e, cx) => {
          if (p.takesClick(e, null)) p.press(open, cx, e.modifiers.alt)
        }),
    )
    .child(h_flex().size_full().items_center().justify_center().child(art))
    .child(cornerButtonEl(b, p, isInert))
}

/** What a met goal made, at the text column, under the goal's bar. */
export function resultEl(b: ResultBlock, p: Paint, isInert: boolean): Element {
  const { note, picture } = b
  const shown =
    picture === null
      ? h_flex().child(buttonEl(b.buttons[0], p, isInert))
      : h_flex().child(pictureEl(b, picture, p, isInert))

  return nestedEl(v_flex(), `indent ${b.id}`, 0, p, lineInsetOf(false))
    .pl(p.edge)
    .child(shown)
    .children(note === null ? [] : [lineEl(note.text, colorOf(p.t, note.tone), 0).pt(CONTROL_GAP)])
}
