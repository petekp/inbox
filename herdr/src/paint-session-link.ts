import type { Element } from 'gpui-kit'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownTab } from '../../core/view/tabs'
import { FILL_RADIUS, pressedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'

/**
 * `el`, which names session `key` in block `line`, as a press that opens its page, on `tab` when one is given, lit while
 * it is the one the person came back from.
 */
export const sessionLinkEl = (
  el: Element,
  { key, line, tab }: { key: SessionKey; line?: string; tab?: ShownTab },
  p: Paint,
  isInert: boolean,
): Element =>
  el
    .rounded(FILL_RADIUS)
    .when(p.leftKey === key, e => e.bg(p.t.raised).text_color(p.t.foreground))
    .when(!isInert, e =>
      e
        .when(p.leftKey !== key, x => x.hover(s => s.bg(p.t.hover)))
        .active(s => s.bg(pressedFillOf(p.t)))
        .on_click((e, cx) => (e.click_count > 1 ? undefined : p.open(key, cx, line, tab))),
    )
