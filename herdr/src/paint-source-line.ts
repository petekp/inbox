import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { cellWidth } from '../../core/domain/text'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import { fromParts, type RowFrom } from '../../core/view/scoped-from'
import { isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import type { SwapMotion } from './form-swap'
import type { RowMotion } from './motion'
import { ownPressEl } from './paint-guard'
import { panelFadeOf } from './paint-panel-fade'
import { fadeEl } from './paint-parts'
import { LINE_HEIGHT } from './paint-theme'
import type { Paint } from './paint-theme'
import { sourceCopiesOf, sourceLinesOf } from './source-lines'

/**
 * How much sooner the part of a line that gives way first does so than the others. Their share of a shrink has to round
 * to nothing, as a text drawn a fraction of a px short is cut.
 */
const FIRST_TO_SHRINK = 1e9

/** The least width a cut first part keeps, in px, so that it shows a letter or two and its "…". */
const LEAD_FLOOR = 26

/** A first part with fewer letters than this is narrower than the floor, so it is never cut. */
const CUT_LETTERS = 6

/** How a first part gives way to what follows it on its line: not at all where it is short, else down to the floor. */
const leadRoomOf = (lead: string): { shrink: number; floor: number } =>
  cellWidth(lead) < CUT_LETTERS ? { shrink: 0, floor: 0 } : { shrink: FIRST_TO_SHRINK, floor: LEAD_FLOOR }

const cutEl = (text: string, { shrink, floor }: { shrink: number; floor: number }): Element =>
  div().flex_shrink(shrink).min_w(floor).truncate().child(text)

/** Where a row came from, after what its line says first. A name too long is cut, and the agent and machine stay whole. */
function fromEls(lead: string | null, from: RowFrom): Element[] {
  const { name, origin } = fromParts(lead, from)

  return [...(name ? [cutEl(name, { shrink: 1, floor: 0 })] : []), ...(origin ? [div().flex_none().child(origin)] : [])]
}

/** The line under an open row's title that the row draws only while it is open, so it comes and goes with its panel. */
export const openFromLineEl = (lead: string | null, from: RowFrom, above: number, left: number, p: Paint): Element =>
  h_flex()
    .min_w(0)
    .pl(left)
    .pt(above)
    .text_color(p.t.muted)
    .children(lead ? [cutEl(lead, leadRoomOf(lead))] : [])
    .children(fromEls(lead, from))

const isClosingOn = (m: RowMotion | undefined): boolean => Boolean(m?.closing)

/**
 * Where an open row came from, at the end of a line that stands while the row is closed. It fades as the row's panel
 * does, and gives its room back to the line as the row starts to close.
 */
function endingEl(
  r: RowBlock,
  shown: RowBlock,
  source: string,
  swap: SwapMotion | null,
  m: RowMotion | undefined,
  p: Paint,
) {
  const { from } = m?.closing ?? shown
  if (from === undefined) return []
  const els = fromEls(source, from)
  if (els.length === 0) return []
  const id = `from ${r.id}`
  const el = h_flex()
    .id(id)
    .flex_shrink(isClosingOn(m) ? FIRST_TO_SHRINK : 1)
    .min_w(0)
    .when(isClosingOn(m), e => e.overflow_hidden())
    .children(els)
  if (swap !== null)
    return [el.opacity(swap.opacity).transition('opacity', { duration: swap.fadeMs, easing: 'ease-out' })]
  const fade = panelFadeOf(r, m, p)

  return [fade === null ? el : fadeEl(el, id, fade.opacity, fade, p)]
}

/**
 * The line under a row's title, muted: its source, where an open row came from, then `age`, which a narrow pane puts
 * here. A session's name keeps to one line. A step the row holds up wraps, to `HELD_STEP_LINES` lines while the row is
 * closed. `ageRoom` is the width every line leaves for that age. `faded` fades what differs between two forms of the row.
 */
export function sourceLineEl(
  r: RowBlock,
  shown: RowBlock,
  swap: SwapMotion | null,
  m: RowMotion | undefined,
  p: Paint,
  place: { left: number; ageRoom: number; age: Element[] },
  faded: (el: Element) => Element,
): Element | null {
  const { source, opens } = shown
  const { left, ageRoom, age } = place
  const line = h_flex().id(`source line ${r.id}`).relative().min_w(0).pl(left)
  if (source === undefined) return age.length > 0 ? line.children(age) : null
  const isWrapped = shown.isPlainSource === true
  const lines = isWrapped ? sourceLinesOf(shown, source, p.heights) : { above: null, last: source }
  const isUnmeasured = lines === null
  const lastText = lines?.last ?? source
  const lead = leadRoomOf(lastText)
  const isClosing = isClosingOn(m)
  const opensSession = opens !== undefined && !isWrapped
  const sourceEl = div()
    .id(`source ${r.id}`)
    .flex_shrink(isUnmeasured || isClosing ? 1 : lead.shrink)
    .min_w(lead.floor)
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
          .child(faded(sourceEl))
          .children(isUnmeasured ? [] : endingEl(r, shown, source, swap, m, p))
          .children(age),
      ),
  )
}
