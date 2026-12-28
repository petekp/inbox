import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { SinceBlock } from './since-block'
import { partsOf } from './paint-status-line'
import { foldChevronEl } from './paint-chevron'
import { wordEls } from './paint-text'
import { surfaceOf } from './paint-frame'
import { FILL_RADIUS, INSIDE_GAP, LIST_GAP, pressedFillOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import type { NoteLine } from '../../core/view/steps-note'

/** The note's surface, behind its content. It fills the content's box, so it opens and shuts as the box springs. */
export const sinceSurfaceEl = (id: string, p: Paint): Element =>
  div().id(id).absolute().inset_0().rounded(FILL_RADIUS).bg(surfaceOf(p.t))

const lineOf = ({ text, why }: NoteLine, t: Theme): Element =>
  why === null
    ? div().min_w(0).whitespace_normal().child(text)
    : h_flex()
        .min_w(0)
        .flex_wrap()
        .whitespace_normal()
        .children([...wordEls(text, t.foreground), ...wordEls(why, t.muted)])

/** The note's text, which starts where the page's other text does. The whole title line opens and shuts it. */
export function sinceEl(b: SinceBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('since', b.id, null, p)
  const title = h_flex()
    .id(`since ${b.id}`)
    .items_start()
    .px(p.edge)
    .py(LIST_GAP)
    .rounded(FILL_RADIUS)
    .accessibility_label(b.title)
    .when(!isInert, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => (e.click_count > 1 ? undefined : p.press(b.toggle, cx, e.modifiers.alt))),
    )
    .child(partEl('name', div().min_w(0).whitespace_normal().font_semibold().child(b.title)))
    .child(foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert }))
  const parts = b.parts.map(part =>
    v_flex()
      .gap(INSIDE_GAP)
      .child(div().text_color(t.muted).child(part.label))
      .children(part.lines.map(l => lineOf(l, t))),
  )

  return v_flex()
    .child(title)
    .child(
      partEl(
        'under',
        v_flex().when(parts.length > 0, e => e.px(p.edge).pb(LIST_GAP).gap(LIST_GAP).children(parts)),
      ),
    )
}
