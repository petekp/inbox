import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { foldOf } from './fold-all'
import type { SinceBlock } from './since-block'
import { partsOf } from './paint-status-line'
import { markEl } from './paint-parts'
import { foldChevronEl } from './paint-chevron'
import { FILL_RADIUS, LIST_GAP, SMALL_GAP, pressedFillOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** One sentence, after its mark. */
const sentenceEl = ({ mark, text }: SinceBlock['sentences'][number], t: Theme): Element =>
  h_flex().items_start().child(markEl(mark, t)).child(div().flex_1().min_w(0).whitespace_normal().child(text))

/** The note's text, which starts where the page's other text does. The whole title line opens and shuts it. */
export function sinceEl(b: SinceBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('since', b.id, null, p)
  const { toggle } = b
  const canPress = toggle !== null && !isInert
  const titleText = div().min_w(0).whitespace_normal().child(b.title)
  const title = h_flex()
    .id(`since ${b.id}`)
    .items_start()
    .px(p.edge)
    .py(LIST_GAP)
    .rounded(FILL_RADIUS)
    .accessibility_label(b.title)
    .when(canPress, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => {
          if (toggle !== null && p.takesClick(e, foldOf(toggle.does))) p.press(toggle, cx, e.modifiers.alt)
        }),
    )
    .child(partEl('name', toggle === null ? titleText.text_color(t.muted) : titleText.font_semibold()))
    .children(toggle === null ? [] : [foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert })])
  const sentences = v_flex()
    .gap(SMALL_GAP)
    .children(b.sentences.map(x => sentenceEl(x, t)))
    .children(b.later === null ? [] : [div().text_color(t.muted).child(b.later)])

  return v_flex()
    .id(`since-note ${b.id}`)
    .when(!isInert, e => e.on_hover((isOver, cx) => p.overNote(b.id, isOver, cx)))
    .child(title)
    .child(
      partEl(
        'under',
        v_flex().when(b.sentences.length > 0, e => e.px(p.edge).pb(LIST_GAP).child(sentences)),
      ),
    )
}
