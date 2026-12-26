import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import type { Block } from './blocks'
import { fillOf, hoverOf } from './paint-frame'
import { firstLineAt } from './paint-gaps'
import { pressedFillOf, pressedOverOf, scopedId } from './paint-theme'
import type { Paint } from './paint-theme'

type Pressable = {
  b: Block
  label: string
  /** `isAll` is set while Option is held. */
  press: (cx: Context, isAll: boolean) => void
  isSelected: boolean
}

/**
 * The layers that make all of `b` one press: the fill of a hover or press, under what the block draws, and `bright`, a
 * copy of its quiet part in the text color, over it. The copy fades in on hover, since the kit styles an element only on
 * its own hover.
 */
export function pressLayers(
  { b, label, press, isSelected }: Pressable,
  bright: Element[],
  p: Paint,
  isInert: boolean,
): { under: Element; over: Element } {
  const { t } = p
  const fill = fillOf(b, p)
  const layer = () => div().absolute().top(fill.top).bottom(0).left(fill.left).right(fill.right)
  const under = layer()
    .id(scopedId(`press ${b.id}`, p))
    .rounded(fill.radius)
    .when(!isInert, e =>
      e
        .accessibility_label(label)
        .when(!isSelected, h => h.hover(s => s.bg(hoverOf(p))))
        .active(s => s.bg(isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t)))
        .on_click((e, cx) => {
          const isSecondClick = e.click_count > 1
          if (!isSecondClick) press(cx, e.modifiers.alt)
        }),
    )
  const over = layer()
    .id(scopedId(`bright ${b.id}`, p))
    .opacity(isSelected ? 1 : 0)
    .when(!isInert, e => e.hover(s => s.opacity(1)))
    .children(bright.map(e => e.absolute().top(firstLineAt(b) - fill.top)))

  return { under, over }
}
