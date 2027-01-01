import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import type { RowFrom } from '../../core/view/scoped-from'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import type { SwapMotion } from './form-swap'
import type { RowMotion } from './motion'
import { ownPressEl } from './paint-guard'
import { panelFadeOf } from './paint-panel-fade'
import { fadeEl } from './paint-parts'
import { LINE_HEIGHT } from './paint-theme'
import type { Paint } from './paint-theme'
import { lineShares, type Share } from './line-shares'
import { sourceCopiesOf, sourceLinesOf } from './source-lines'

/** How much more the end of a closing row's line gives way than its first part, so that only the end does. */
const FIRST_TO_SHRINK = 1e9

const cutEl = (text: string, { shrink, least, most }: Share): Element =>
  div()
    .flex_shrink(shrink)
    .min_w(least)
    .when(most !== undefined, e => e.max_w(most ?? 0))
    .truncate()
    .child(text)

const isCut = ({ shrink, most }: Share): boolean => shrink > 0 || most !== undefined

type LineShares = ReturnType<typeof lineShares>

/** Where a row came from, after what its line says first. */
const fromEls = ({ name, origin, nameShare, originShare }: LineShares): Element[] => [
  ...(name ? [cutEl(name, nameShare)] : []),
  ...(origin ? [isCut(originShare) ? cutEl(origin, originShare) : div().flex_none().child(origin)] : []),
]

const endingBoxEl = (shares: LineShares): Element =>
  h_flex().flex_shrink(shares.ending.shrink).min_w(shares.ending.least).children(fromEls(shares))

/** The line under an open row's title that the row draws only while it is open, so it comes and goes with its panel. */
export function openFromLineEl(
  { lead, ...from }: RowFrom & { lead: string | null },
  place: { above: number; left: number; room: number },
  p: Paint,
): Element {
  const shares = lineShares(lead, from, { room: place.room }, p.heights)

  return h_flex()
    .min_w(0)
    .pl(place.left)
    .pt(place.above)
    .text_color(p.t.muted)
    .children(lead && shares.hasLead ? [cutEl(lead, shares.lead)] : [])
    .child(endingBoxEl(shares))
}

const isClosingOn = (m: RowMotion | undefined): boolean => Boolean(m?.closing)

/**
 * Where an open row came from, at the end of a line that stands while the row is closed. It fades as the row's panel
 * does, and gives its room back to the line as the row starts to close.
 */
function endingEl(r: RowBlock, shares: LineShares | null, swap: SwapMotion | null, m: RowMotion | undefined, p: Paint) {
  if (shares === null || !(shares.name || shares.origin)) return []
  const id = `from ${r.id}`
  const el = endingBoxEl(shares)
    .id(id)
    .when(isClosingOn(m), e => e.flex_shrink(FIRST_TO_SHRINK).min_w(0).overflow_hidden())
  if (swap !== null)
    return [el.opacity(swap.opacity).transition('opacity', { duration: swap.fadeMs, easing: 'ease-out' })]
  const fade = panelFadeOf(r, m, p)

  return [fade === null ? el : fadeEl(el, id, fade.opacity, fade, p)]
}

/**
 * The line under a row's title, muted: its source, where an open row came from, then `age`, which a narrow pane puts
 * here. A session's name keeps to one line. A step the row holds up wraps, to `HELD_STEP_LINES` lines while the row is
 * closed. `room` is the line's width, and `ageRoom` what of it every line leaves for that age. `faded` fades what differs between two forms of the row.
 */
export function sourceLineEl(
  r: RowBlock,
  shown: RowBlock,
  swap: SwapMotion | null,
  m: RowMotion | undefined,
  p: Paint,
  place: { left: number; room: number; ageRoom: number; age: Element[] },
  faded: (el: Element) => Element,
): Element | null {
  const { source, opens } = shown
  const { left, room, ageRoom, age } = place
  const line = h_flex().id(`source line ${r.id}`).relative().min_w(0).pl(left)
  if (source === undefined) return age.length > 0 ? line.children(age) : null
  const isWrapped = shown.isPlainSource === true
  const lines = isWrapped ? sourceLinesOf(shown, source, p.heights) : { above: null, last: source }
  const isUnmeasured = lines === null
  const lastText = lines?.last ?? source
  const { from } = m?.closing ?? shown
  const shares =
    from && lines !== null
      ? lineShares(lastText, from, { room: room - ageRoom, isContinued: lines.above !== null }, p.heights)
      : null
  const isSharing = shares !== null && !isClosingOn(m)
  const isLastShown = !isSharing || shares.hasLead
  const opensSession = opens !== undefined && !isWrapped
  const sourceEl = div()
    .id(`source ${r.id}`)
    .flex_shrink(isSharing ? shares.lead.shrink : 1)
    .min_w(isSharing ? shares.lead.least : 0)
    .when(!isUnmeasured, e => e.truncate())
    .when(isUnmeasured, e => e.whitespace_normal())
    .when(isUnmeasured && !isOpenRow(r), e => e.max_h(HELD_STEP_LINES * LINE_HEIGHT).overflow_hidden())
    .when(opensSession, e =>
      ownPressEl(e, p)
        .hover(s => s.text_color(p.t.foreground))
        .active(s => s.text_color(p.t.foreground))
        .on_click((e, cx) => {
          cx.stop_propagation()
          if (p.takesClick(e, null) && opens !== undefined) p.open(opens, cx)
        }),
    )
    .child(lastText)
  const copies = isWrapped ? sourceCopiesOf(shown, source, p.heights) : []
  const copyEl = ({ key, text }: { key: string; text: string }) =>
    div()
      .id(`copy ${key}`)
      .absolute()
      .top(0)
      .left(0)
      .right(ageRoom)
      .opacity(0)
      .on_size_change(p.sizeReport(key, true))
      .child(text)

  return line.child(
    v_flex()
      .flex_1()
      .min_w(0)
      .relative()
      .text_color(p.t.muted)
      .children(copies.map(copyEl))
      .children(lines?.above ? [faded(div().id(`source above ${r.id}`).pr(ageRoom).child(lines.above))] : [])
      .child(
        h_flex()
          .min_w(0)
          .children(isLastShown ? [faded(sourceEl)] : [])
          .children(endingEl(r, shares, swap, m, p))
          .children(age),
      ),
  )
}
