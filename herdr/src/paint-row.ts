import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { WIDEST_AGES } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowPart } from '../../core/view/row-parts'
import { ENTER_FADE_MS } from '../../core/view/row-motion'
import { isAnswerLine, isOpenRow } from './blocks'
import type { RowBlock } from './blocks'
import { INSET, hoverFillOf, pressedFillOf, pressedOverOf, selectedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { markEl } from './paint-parts'
import type { SwapMotion } from './form-swap'
import { ROW_FILL } from './paint-frame'
import { padOf } from './paint-gaps'
import { sizeEl, titleEl } from './paint-space'
import { restId, widestAgeKey, widestWordKey } from './heights'
import { markTintOf, titleColorOf } from './paint-title-tint'
import { titleTextEl } from './paint-title-text'
import { shortTitleOf } from './title-cut'
import { titleLineEls, undoLineEls } from './paint-row-lines'
import { panelEl } from './paint-row-panel'
import { bodyLineEl } from './paint-body-line'
import { iconEl } from './paint-icon'
import { panelFadeEl } from './paint-panel-fade'
import { sourceLineEl } from './paint-source-line'
import { widthCopyEl } from './paint-width-copy'
import { contentWidth, rowColumns, rowStep } from './row-columns'

/** Paints a row block: its title, any lines under its title, and its panel. */
export function rowEl(r: RowBlock, p: Paint): Element {
  const { t } = p
  const m = p.motion.get(r.id)
  const isInert = m?.state === 'leaving' || m?.blockSwap?.isOut === true
  const isOpen = isOpenRow(r)
  const isPressable = r.isSelectable && !isInert
  const swap = m?.swap ?? null
  const shown = swap?.from ?? r
  const x = rowColumns(r)
  const mark = markEl(shown.mark, t, markTintOf(shown, p)).id(`mark ${r.id}`)
  const widestAge = shown.age === null ? undefined : p.heights.widthOf(widestAgeKey(r.id))
  const ageFit = ageFitOf(r, shown, widestAge, p)
  const shownMark = swap?.isMarkFaded ? swapFadeEl(swap, mark) : mark
  const isAgeUnder = ageFit === 'under'
  const under = isAgeUnder ? ageEls(r, shown, swap, p, null) : []
  const beside = isAgeUnder ? [] : ageEls(r, shown, swap, p, widestAge ?? 0)
  const fill = ROW_FILL
  const isMeasuring = ageFit === 'measuring'
  const isOtherTitle = isAnswerLine(shown) !== isAnswerLine(r)
  const title = titleTextEl(isOtherTitle ? shown : r, p, titleColorOf(r, p))
  const line = h_flex()
    .id(`title ${r.id}`)
    .items_start()
    .when(!r.isAtEdge, e => e.child(r.icon ? iconEl(r, r.icon, t) : shownMark))
    .child(
      titleBoxEl(
        r,
        unseenWhile(isMeasuring, swap?.isTitleSwapped ? swapFadeEl({ ...swap, ...swap.title }, title) : title),
      ),
    )
    .when(ageFit !== null, e => e.child(widestWordEl(r, p)))
    .when(shown.age !== null, e => e.child(widestAgeEl(r, p)))
    .children(beside.map(a => unseenWhile(isMeasuring, a)))
  const ageRoom = isAgeUnder ? (widestAge ?? 0) + INSET : 0
  const place = { left: x.text, room: contentWidth(r, p) - x.text, ageRoom, age: under }
  const sourceLine = sourceLineEl(r, shown, swap, m, p, place, el => ageSwappedEl(swap, el))
  const { lines, over } = titleLineEls(
    r,
    shown,
    m,
    p,
    (l, n, fade = el => el) => {
      const above = partPt(n === 0 ? 'title' : 'titleStatus', 'titleStatus')
      const el = div().child(fade(bodyLineEl({ ...l, part: 'titleStatus' }, above, p, x, r.isSelected)))
      return l.isHidden ? el.opacity(0) : el
    },
    el => panelFadeEl(r, m, p, el),
  )
  const titleOrSource: RowPart = shown.source !== undefined && shown.isPlainSource ? 'holdsUp' : 'title'
  const titleEnd: RowPart = lines.length > 0 ? 'titleStatus' : titleOrSource

  return v_flex()
    .id(`row ${r.id}`)
    .ml(fill.left)
    .mr(fill.right)
    .pl(p.edge - fill.left + r.depth * rowStep(r, p))
    .pr(p.edge - fill.right)
    .py(padOf(r))
    .rounded(fill.radius)
    .when(isPressable && !isOpen && r.icon !== undefined, e => e.accessibility_label(r.icon?.label ?? ''))
    .when(isPressable, e =>
      e
        .when(!r.isSelected, h => h.hover(s => s.bg(hoverFillOf(t))))
        .active(s => s.bg(r.isSelected ? pressedOverOf(t, selectedFillOf(t)) : pressedFillOf(t)))
        .on_click((e, cx) => {
          const isFold = isOpen || r.isCollapsed === true
          if (p.takesClick(e, r.id)) p.turnRow(r.id, { isOpen, isAll: isFold && e.modifiers.alt }, cx)
        }),
    )
    .child(titleEl(r, p, line))
    .child(
      sizeEl(
        restId(r.id),
        p,
        v_flex()
          .children(sourceLine ? [sourceLine] : [])
          .child(
            v_flex()
              .id(`form ${r.id}`)
              .when(swap !== null, e => swapFadeEl(swap, e))
              .children(lines.slice(0, 1))
              .children(undoLineEls(shown, m, p, x, isInert || shown !== r))
              .children(lines.slice(1))
              .children(over)
              .children(panelEl(r, shown, m, p, x, isInert, titleEnd)),
          ),
      ),
    )
}

/** A row's title text, in the width its line has left. */
const titleBoxEl = (r: RowBlock, text: Element): Element =>
  h_flex().id(`title text ${r.id}`).flex_1().min_w(0).items_start().child(text)

/** Each word of a row's title on a line of its own, so its width is the widest word's. */
const widestWordEl = (r: RowBlock, p: Paint): Element =>
  widthCopyEl(`widest word ${r.id}`, widestWordKey(r.id), r.title.split(/\s+/).join('\n'), p)

/**
 * The widest age forms, so the age's place and the title's width do not change as its digits do. Measuring the age
 * shown would move it between beside and under the title as it grows a digit, and its first draw at a new width would
 * use the old one.
 */
const widestAgeEl = (r: RowBlock, p: Paint): Element =>
  widthCopyEl(`widest age ${r.id}`, widestAgeKey(r.id), WIDEST_AGES.join('\n'), p)

/** `el` at no opacity while `isUnseen`. */
const unseenWhile = (isUnseen: boolean, el: Element): Element => (isUnseen ? el.opacity(0) : el)

/**
 * Where a row's age goes when it sits alone beside its title: `under` the title, which keeps its whole line, when the
 * title's column beside the age would be narrower than the title's widest word, so the text layout would break that
 * word inside itself, else `beside` it. Before the row's first measure, `measuring`, and the title's words and the age
 * draw hidden, so a broken word never shows. The mark still shows. After that, a changed title
 * uses the widths last measured until its own arrive, so a row on screen never hides its words. A title that draws on
 * one line, cut with an ellipsis, breaks no word, so its row waits for no measure. Null when the rule does not apply.
 */
function ageFitOf(
  r: RowBlock,
  shown: RowBlock,
  widestAge: number | undefined,
  p: Paint,
): 'beside' | 'under' | 'measuring' | null {
  if (shown.age === null) return null
  if (isAnswerLine(r)) return 'beside'
  const word = p.heights.widthOf(widestWordKey(r.id))
  const isOneLine = !isOpenRow(r) && shortTitleOf(r, p.heights).isOneLine
  if (word === undefined || widestAge === undefined) return isOneLine ? null : 'measuring'
  const titleRoom = contentWidth(r, p) - rowColumns(r).text

  return word > titleRoom - INSET - widestAge + 0.5 ? 'under' : 'beside'
}

/**
 * `el` fading with the row's form when its age or source changes (`isAgeSwapped`). An age that was hidden and shows in a
 * row that keeps its form fades in.
 */
const ageSwappedEl = (swap: SwapMotion | null, el: Element): Element =>
  swap?.isAgeSwapped
    ? swapFadeEl(swap, el)
    : el.opacity(1).transition('opacity', { duration: ENTER_FADE_MS, easing: 'ease-out' })

/**
 * A row's age, muted, beside its title, or on the line under it where the title's widest word would not fit beside the
 * age (`ageFitOf`), after the row's source when it has one. A hidden age keeps its room beside the title, and takes
 * none under it. `besideRoom` is that room's least width, the widest age's, so a title wraps at the same words as its
 * age ticks, or null for an age under the title.
 */
function ageEls(r: RowBlock, shown: RowBlock, swap: SwapMotion | null, p: Paint, besideRoom: number | null): Element[] {
  const { isAgeHidden } = shown
  const isUnderTitle = besideRoom === null
  if (shown.age === null || (isAgeHidden && isUnderTitle)) return []
  const followsSource = isUnderTitle && shown.source !== undefined
  const text = div()
    .id(`age ${r.id}`)
    .flex_none()
    .text_color(p.t.muted)
    .child(followsSource ? `${DOT}${shown.age}` : shown.age)
  const el = isUnderTitle ? text : text.ml(INSET).min_w(besideRoom).text_right()

  return [isAgeHidden ? el.opacity(0) : ageSwappedEl(swap, el)]
}

/**
 * `el` fading as a row changes form between settled and not settled: the lines under the title of the form it leaves,
 * or its mark, fade out, and those of the form it takes fade in (`swapMotion`).
 */
const swapFadeEl = (swap: SwapMotion | null, el: Element): Element =>
  swap ? el.opacity(swap.opacity).transition('opacity', { duration: swap.fadeMs, easing: 'ease-out' }) : el
