import type { Element } from 'gpui-kit'
import type { SessionKey } from '../../core/domain/session-tree'
import { FILL_RADIUS, hoverFillOf, pressedFillOf, pressedOverOf } from './paint-theme'
import type { Paint } from './paint-theme'

/**
 * `el`, which names session `key` in block `line`, as a press that opens its page, lit while it is the one the person
 * came back from.
 */
export const sessionLinkEl = (
  el: Element,
  { key, line }: { key: SessionKey; line: string },
  p: Paint,
  isInert: boolean,
): Element =>
  el
    .rounded(FILL_RADIUS)
    .when(p.leftKey === key, e => e.bg(p.t.raised).text_color(p.t.foreground))
    .when(!isInert, e =>
      e
        .when(p.leftKey !== key, x => x.hover(s => s.bg(hoverFillOf(p.t))))
        .active(s => s.bg(p.leftKey === key ? pressedOverOf(p.t, p.t.raised) : pressedFillOf(p.t)))
        .on_click((e, cx) => {
          if (p.takesClick(e, null)) p.open(key, cx, line)
        }),
    )
