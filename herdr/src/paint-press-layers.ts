import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import type { Block } from './blocks'
import { ROW_FILL } from './paint-frame'
import { padOf } from './paint-gaps'
import { hoverFillOf, pressedFillOf, pressedOverOf, selectedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'

type Pressable = {
  b: Block
  label: string
  /** `isAll` is set while Option is held. */
  press: (cx: Context, isAll: boolean) => void
  /** The fold a press opens or shuts in place, or null when it opens a page. */
  turns: string | null
  isSelected: boolean
  /** Whether it opens the session the person came back from, which lights it until their next move. */
  isCameFrom: boolean
}

/**
 * The layers that make all of `b` one press: the fill of a hover or press, under what the block draws, and `bright`, a
 * copy of its quiet part in the text color, over it. The copy fades in on hover, since the kit styles an element only on
 * its own hover.
 */
export function pressLayers(
  { b, label, press, turns, isSelected, isCameFrom }: Pressable,
  bright: Element[],
  p: Paint,
  isInert: boolean,
): { under: Element; over: Element } {
  const { t } = p
  const fill = ROW_FILL
  const restFill = isSelected ? selectedFillOf(t) : isCameFrom ? t.raised : null
  const layer = () => div().absolute().top(0).bottom(0).left(fill.left).right(fill.right)
  const under = layer()
    .id(`press ${b.id}`)
    .rounded(fill.radius)
    .when(isCameFrom && !isSelected, e => e.bg(t.raised))
    .when(!isInert, e =>
      e
        .accessibility_label(label)
        .when(!isSelected && !isCameFrom, h => h.hover(s => s.bg(hoverFillOf(t))))
        .active(s => s.bg(restFill === null ? pressedFillOf(t) : pressedOverOf(t, restFill)))
        .on_click((e, cx) => {
          if (p.takesClick(e, turns)) press(cx, e.modifiers.alt)
        }),
    )
  const over = layer()
    .id(`bright ${b.id}`)
    .opacity(isSelected ? 1 : 0)
    .when(!isInert, e => e.hover(s => s.opacity(1)))
    .children(bright.map(e => e.absolute().top(padOf(b))))

  return { under, over }
}
