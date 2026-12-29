import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import type { PointsPage, PointsSend } from '../../core/view/points-page'
import { button } from './blocks'
import { pillEl } from './paint-points-parts'
import type { Ink, PointsActs } from './paint-points-parts'
import { HEAD_TEXT, TEXT } from './paint-theme'
import { BAR_H } from './points-layout'

/** The bar over the picture: the way back, the question, why the last send did not go, and the buttons that send. */
export function pointsBarEl(page: PointsPage, left: number, inks: Ink, acts: PointsActs): Element {
  const { title, note, allGood, send } = page
  const sendEl = (id: string, s: PointsSend, isFilled: boolean) => {
    const press =
      s.press && acts.press(button(id, s.label, 'primary', { is: 'press', press: s.press, effects: [], kind: null }))

    return pillEl({ id, label: s.label, isFilled, press }, inks)
  }

  return h_flex()
    .absolute()
    .left(0)
    .top(0)
    .w_full()
    .h(BAR_H)
    .pl(left)
    .pr(14)
    .gap(8)
    .items_center()
    .text_color(inks.ink)
    .child(
      pillEl(
        {
          id: 'points back',
          label: '‹ Back',
          tip: 'Back (Esc)',
          isPlain: true,
          press: acts.on([{ type: 'leave-points' }]),
        },
        inks,
      ),
    )
    .child(div().flex_1().min_w(0).truncate().text_size(HEAD_TEXT).font_weight(600).child(title))
    .when(note !== null, e =>
      e.child(
        div()
          .flex_shrink_1()
          .min_w(0)
          .truncate()
          .text_size(TEXT)
          .child(note ?? ''),
      ),
    )
    .when(allGood !== null, e => (allGood ? e.child(sendEl('points all good', allGood, false)) : e))
    .child(sendEl('points send', send, true))
}
