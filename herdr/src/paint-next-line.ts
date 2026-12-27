import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { NEXT_SESSION_HEADING, type NextSession } from '../../core/view/next-session'
import { DOT, shortAgo } from '../../core/view/rows'
import { enterDelayMs } from '../../core/view/row-motion'
import { nextLineId, type DrawnNext } from './next-line'
import { pageArrowEl } from './paint-chevron'
import { boxOpensAt, fadeEl } from './paint-parts'
import { sessionLinkEl } from './paint-session-link'
import { INSET, LINK_PAD, SECTION_GAP, SMALL_GAP, TEXT_PILL_PAD_X } from './paint-theme'
import type { Paint } from './paint-theme'

/**
 * The line's press: the session's name, then what waits there and the ›. Where both do not fit on one line, the name has
 * a line to itself, cut at its end when it is wider still.
 */
function lineEl(id: string, to: NextSession, next: DrawnNext, p: Paint, isInert: boolean): Element {
  const { t } = p
  const waits = to.at === null ? to.what : `${to.what}${DOT}${shortAgo(p.now - to.at)}`
  const link = h_flex()
    .id(`${id} ${to.sessionKey}`)
    .min_w(0)
    .flex_wrap()
    .justify_center()
    .gap_x(INSET)
    .px(TEXT_PILL_PAD_X)
    .py(LINK_PAD)
    .accessibility_label(`Open ${to.name}: ${waits}`)
    .child(div().min_w(0).max_w_full().truncate().child(to.name))
    .child(h_flex().flex_none().gap(SMALL_GAP).text_color(t.muted).child(waits).child(pageArrowEl(t.muted)))
    .when(!isInert, e =>
      e
        .on_hover((isOver, cx) => {
          next.over(isOver)
          if (!isOver) p.redraw(cx)
        })
        .on_mouse_move(() => next.over(true)),
    )

  return sessionLinkEl(link, { key: to.sessionKey, tab: next.tab }, p, isInert)
}

/**
 * The heading and the line that name the session empty block `id` points to. They fade as the line comes and goes. The
 * empty text alone sets the width they share, so a long name is cut rather than widening the text above it.
 */
export function nextLineEl(id: string, next: DrawnNext, p: Paint, isInert: boolean): Element {
  const { line, opacity, fadeMs, startsAt } = next.motion
  const key = nextLineId(id)
  const height = p.heights.get(key)
  const isGoing = opacity === 0

  return v_flex()
    .id(key)
    .w(0)
    .min_w_full()
    .items_center()
    .pt(SECTION_GAP)
    .on_size_change(p.sizeReport(key))
    .child(div().text_center().whitespace_normal().text_color(p.t.muted).child(NEXT_SESSION_HEADING[next.tab]))
    .child(
      h_flex()
        .w_full()
        .justify_center()
        .child(lineEl(key, line, next, p, isInert || isGoing)),
    )
    .when(opacity !== null, e =>
      fadeEl(
        e,
        key,
        opacity ?? 1,
        { duration: fadeMs, startsAt: startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0)) },
        p,
      ),
    )
}
