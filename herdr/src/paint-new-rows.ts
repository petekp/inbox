import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex } from 'gpui-base'
import { SCROLL_FADE_MS } from '../../core/view/scroll-fades'
import { ownPressEl } from './paint-guard'
import { buttonEl, fadeEl } from './paint-parts'
import type { ListScroll } from './paint-list'
import { BUTTON_H, EDGE, SMALL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import type { NewRowsButton } from './still-all'
import { NO_BREAK_SPACE } from './styled-words'

const PILL = 'new rows'

const ARROWS = { above: `${NO_BREAK_SPACE}↑`, in: '', below: `${NO_BREAK_SPACE}↓` } as const

/**
 * The button for the rows that wait to come onto All, over the end of the list, where it takes no room from the rows.
 * Its arrow says which way the first of them goes. A press goes there. It fades out with the words it had. A
 * long name is cut, so the button keeps one line.
 */
export function newRowsEls(p: Paint, scroll: ListScroll | null, newRows: NewRowsButton | null, isLeaving: boolean) {
  const shown = newRows ?? scroll?.lastNewRows ?? null
  const isGone = newRows === null && (p.fades.shownOf(PILL, p.now) ?? 0) === 0
  if (shown === null || isGone) return []
  const { button, firstId, afterId } = shown
  const labelEnd = (button.labelEnd ?? '') + ARROWS[scroll?.sideOf(afterId) ?? 'in']
  const press: Paint['press'] = (...pressed) => {
    scroll?.showBlock(firstId)
    p.press(...pressed)
  }
  const isInert = isLeaving || newRows === null
  const pill = div()
    .id(PILL)
    .flex_shrink_1()
    .min_w(0)
    .rounded(BUTTON_H / 2)
    .bg(p.t.background)
    .child(buttonEl({ ...button, labelEnd }, { ...p, press }, isInert).accessibility_label(button.label + labelEnd))
  const guarded = isInert ? pill : ownPressEl(pill, p)
  const duration = newRows === null ? SCROLL_FADE_MS.leave : SCROLL_FADE_MS.enter
  const el: Element = h_flex()
    .absolute()
    .left(0)
    .right(0)
    .bottom(SMALL_GAP)
    .px(EDGE)
    .justify_center()
    .child(fadeEl(guarded, PILL, newRows === null ? 0 : 1, { duration }, p))

  return [el]
}
