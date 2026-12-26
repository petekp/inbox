import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { TEXT_END_BEARING_PT, CONTROL_REACH_PT, LINE_LEADING_PT } from '../../core/view/layout'
import { partPt } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowPart } from '../../core/view/row-parts'
import { LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { BodyLine, RowBlock } from './blocks'
import { BOX_RADIUS, FILL_RADIUS, INSET, LINE_HEIGHT, MARK_W, pressedFillOf, pressedOverOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { controlsOpening, fieldEl } from './paint-field'
import { boxOpensAt, buttonsEl, fadeEl, markEl } from './paint-parts'
import { isStatusUnder } from './held-line'
import { underId } from './under-line'
import type { RowMotion } from './motion'
import type { SwapMotion } from './form-swap'
import { fillOf, hoverOf, isOnCards } from './paint-frame'
import { padOf } from './paint-gaps'
import { fitEl, sizeEl, titleEl } from './paint-space'
import { panelId, restId, widestAgeKey, widestWordKey } from './heights'
import { markTintOf, resultTintOf, titleColorOf } from './paint-title-tint'
import { titleTextEl } from './paint-title-text'
import { titleFormOf } from './title-cut'
import { contentWidth, rowStep, titleLineWidth } from './row-width'
import { addedLinesEls, isOnSettledLine, settledLineEl, titleLineEls } from './paint-row-lines'
import { withDropped } from './body-lines'
import { isSideBySide, trunkEl } from './paint-tree'
import { ownPressEl } from './paint-guard'
import { bodyLineEl } from './paint-body-line'
import { fromLineEl } from './paint-from-line'
import { panelFadeEl } from './paint-panel-fade'
import { isWarningDrawn, rowWarningEl, warningBoxEl } from './paint-warning'
import { widthCopyEl } from './paint-width-copy'

/** Paints a row block: its title, its tree trunk, any lines under its title, and its panel. */
export function rowEl(r: RowBlock, p: Paint): Element {
  const { t } = p
  const m = p.motion.get(r.id)
  const isInert = m?.state === 'leaving' || m?.blockSwap?.isOut === true
  const isOpen = isOpenRow(r)
  const isPressable = r.isSelectable && !isInert
  const swap = m?.swap ?? null
  const shown = swap?.from ?? r
  const hasTree = (m?.closing ?? shown).body.some(l => l.tree !== undefined)
  const isPanelFadingOut = swap?.panel === 0
  const isTrunkFadingWithForm =
    swap !== null && !isPanelFadingOut && (swap.from !== null || swap.isWaiting || m?.isPanelWithLines === true)
  const mark = markEl(shown.mark, t, markTintOf(shown, p)).id(`mark ${r.id}`)
  const trunkFadeEl = (el: Element) =>
    isTrunkFadingWithForm ? swapFadeEl(trunkSwapOf(swap, r, p), el) : panelFadeEl(r, m, p, el)
  const trunk = trunkEl(LINE_HEIGHT, null, t, r.isSelected).id(`trunk ${r.id}`)
  const ageFit = ageFitOf(r, shown, p)
  const isAgeUnder = ageFit === 'under'
  const under = [...sourceEls(r, shown, swap, p), ...(isAgeUnder ? ageEls(r, shown, swap, p, true) : [])]
  const beside = isAgeUnder ? [] : ageEls(r, shown, swap, p, false)
  const fill = fillOf(r, p)
  const isMeasuring = ageFit === 'measuring'
  const line = h_flex()
    .id(`title ${r.id}`)
    .items_start()
    .when(hasTree, e => e.relative().child(trunkFadeEl(trunk)))
    .when(!r.isAtEdge, e => e.child(swap?.isMarkFaded ? swapFadeEl(swap, mark) : mark))
    .child(titleBoxEl(r, unseenWhile(isMeasuring, titleTextEl(r, p, titleColorOf(r, p)))))
    .when(ageFit !== null, e => e.child(widestWordEl(r, p)).child(widestAgeEl(r, p)))
    .children(beside.map(a => unseenWhile(isMeasuring, a)))
  const sourceLine =
    under.length > 0
      ? h_flex()
          .id(`source line ${r.id}`)
          .relative()
          .min_w(0)
          .pl(r.isAtEdge ? 0 : MARK_W)
          .children(under)
          .when(hasTree, e => e.child(trunkFadeEl(trunkEl(0, null, t, r.isSelected).id(`trunk ${r.id} source`))))
      : null
  const { lines, over } = titleLineEls(
    r,
    shown,
    m,
    p,
    (l, n, fade = el => el) => {
      const line = r.isAtEdge ? { ...l, isAtEdge: true as const } : l
      const above = partPt(n === 0 ? 'title' : 'titleStatus', 'titleStatus')
      const el = fade(bodyLineEl(line, above, t, r.isSelected))
      if (l.settled) return settledLineEl(el, l.settled, above, p, isInert || l.settled !== r)
      return l.isHidden ? el.opacity(0) : el
    },
    n => (hasTree ? panelFadeEl(r, m, p, trunkEl(0, null, t, r.isSelected).id(`trunk ${r.id} ${n}`)) : null),
    el => panelFadeEl(r, m, p, el),
  )
  const titleEnd: RowPart = lines.length > 0 ? 'titleStatus' : 'title'

  return v_flex()
    .id(`row ${r.id}`)
    .ml(fill.left)
    .mr(fill.right)
    .pl(p.edge - fill.left + r.depth * rowStep(r, p))
    .pr(p.edge - fill.right)
    .py(padOf(r))
    .rounded(fill.radius)
    .when(isPressable, e =>
      e
        .when(!r.isSelected, h => h.hover(s => s.bg(hoverOf(p))))
        .active(s => s.bg(r.isSelected ? pressedOverOf(t, t.selected) : pressedFillOf(t)))
        .on_click((e, cx) => {
          // The second click of a double-click would press what the first one moved under the pointer.
          if (e.click_count > 1) return
          if (isOpen || r.isCollapsed) p.collapse(r.id, isOpen, cx, e.modifiers.alt)
          else p.select(r.id, cx)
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
              .children(lines)
              .children(over)
              .children(panelEl(r, shown, m, p, isInert, titleEnd)),
          ),
      ),
    )
}

/** A row's title text, in the width its line has left. */
const titleBoxEl = (r: RowBlock, text: Element): Element =>
  h_flex().id(`title text ${r.id}`).flex_1().min_w(0).items_start().child(text)

/**
 * The widest forms an age takes in its first 99 minutes, as `shortAgo` writes it: "now", and two digits before "m",
 * the widest of its units. An hour or day age has at most two digits for 99 days.
 */
const WIDEST_AGES = ['now', '00m']

/** Each word of a row's title on a line of its own, so its width is the widest word's. */
const widestWordEl = (r: RowBlock, p: Paint): Element =>
  widthCopyEl(`widest word ${r.id}`, widestWordKey(r.id), r.title.split(/\s+/).join('\n'), p)

/**
 * The widest age forms, so the age's place does not change as its digits do. Measuring the age shown would move it
 * between beside and under the title as it grows a digit, and its first draw at a new width would use the old one.
 */
const widestAgeEl = (r: RowBlock, p: Paint): Element =>
  widthCopyEl(`widest age ${r.id}`, widestAgeKey(r.id), WIDEST_AGES.join('\n'), p)

/** `el` at no opacity while `isUnseen`. */
const unseenWhile = (isUnseen: boolean, el: Element): Element => (isUnseen ? el.opacity(0) : el)

/**
 * Where a row's age goes when it sits alone beside its title: `under` the title, which keeps its whole line, when the
 * title's column beside the age would be narrower than the title's widest word, so the text layout would break that
 * word inside itself, else `beside` it. Before the row's first measure, `measuring`, and the title's words and the age
 * draw hidden, so a broken word never shows. The mark and the tree's trunk still show. After that, a changed title
 * uses the widths last measured until its own arrive, so a row on screen never hides its words. Null when the rule does not apply: a row with
 * no age, and a row whose title draws on one line, cut with an ellipsis, which breaks no word.
 */
function ageFitOf(r: RowBlock, shown: RowBlock, p: Paint): 'beside' | 'under' | 'measuring' | null {
  if (shown.age === null) return null
  const swapFrom = p.motion.get(r.id)?.swap?.from ?? null
  const word = p.heights.widthOf(widestWordKey(r.id))
  const age = p.heights.widthOf(widestAgeKey(r.id))
  if (!isOpenRow(r) && titleFormOf(r, swapFrom, p.heights).isOneLine) return null
  if (word === undefined || age === undefined) return 'measuring'

  return word > titleLineWidth(r, p) - INSET - age + 0.5 ? 'under' : 'beside'
}

/** `el` fading with the row's form when its age or source changes (`isAgeSwapped`). */
const ageSwappedEl = (swap: SwapMotion | null, el: Element): Element => (swap?.isAgeSwapped ? swapFadeEl(swap, el) : el)

/**
 * A row's age beside its title. As a settled row comes back, its one-line title still has the age's place, so the age
 * fades in only as that line fades out.
 */
function ageBesideEl(r: RowBlock, swap: SwapMotion | null, p: Paint, el: Element): Element {
  const title = p.motion.get(r.id)?.title ?? null
  const comesBack = r.settled === null && title?.isShortAlone === true
  if (!comesBack) return ageSwappedEl(swap, el)
  const { startsAt, ms } = title.short

  return fadeEl(el, `age ${r.id}`, title.isTallShown ? 1 : 0, { duration: ms, startsAt }, p)
}

/** The source of a row in a card, muted, on the line under its title, cut in its middle. */
function sourceEls(r: RowBlock, shown: RowBlock, swap: SwapMotion | null, p: Paint): Element[] {
  const { source, opens } = shown
  if (source === undefined) return []
  const el = div()
    .id(`source ${r.id}`)
    .flex_shrink_1()
    .min_w(0)
    .truncate()
    .text_ellipsis_middle()
    .text_color(p.t.muted)
    .when(opens !== undefined, e =>
      ownPressEl(e, p)
        .hover(s => s.text_color(p.t.foreground))
        .active(s => s.text_color(p.t.foreground))
        .on_click((e, cx) => {
          cx.stop_propagation()
          const isSecondClick = e.click_count > 1
          if (!isSecondClick && opens !== undefined) p.open(opens, cx)
        }),
    )
    .child(source)

  return [ageSwappedEl(swap, el)]
}

/**
 * A row's age, muted, beside its title, or on the line under it where the title's widest word would not fit beside the
 * age (`ageFitOf`), after the row's source when it has one.
 */
function ageEls(r: RowBlock, shown: RowBlock, swap: SwapMotion | null, p: Paint, isUnderTitle: boolean): Element[] {
  if (shown.age === null) return []
  const followsSource = isUnderTitle && shown.source !== undefined
  const el = div()
    .id(`age ${r.id}`)
    .flex_none()
    .when(!isUnderTitle, a => a.ml(INSET))
    .when(isOnCards(p), a => a.mr(-TEXT_END_BEARING_PT))
    .text_color(p.t.muted)
    .child(followsSource ? `${DOT}${shown.age}` : shown.age)

  return [isUnderTitle ? ageSwappedEl(swap, el) : ageBesideEl(r, swap, p, el)]
}

/**
 * A row's body lines, each `partGap` under the part above, from `titleEnd`, the title's last part. Answers that
 * `isSideBySide` lets share the first answer's line, as the last branch, with the recommendation's reason on one line
 * under them in place of each answer's note. The stopped warning's box, from `warn`, goes above the answers. Returns the
 * lines, the last part they draw and whether they hold the warning's box.
 */
function bodyEls(
  from: RowBlock,
  isSelected: boolean,
  p: Paint,
  isInert: boolean,
  titleEnd: RowPart,
  warn: (gap: number, gapBelow: number, isOnTree: boolean) => Element | null,
): { els: Element[]; end: RowPart; isWarned: boolean } {
  const buttonOf = (id: string | undefined) => from.buttons.filter(b => b.id === id)
  const sideBySide = isSideBySide(from, p) ? from.sideBySide : null
  const answers = sideBySide ? from.buttons.filter(b => sideBySide.optionIds.includes(b.id)) : []
  const first = from.body.find(l => l.optionId)
  const shown: BodyLine[] = sideBySide
    ? from.body.flatMap((l): BodyLine[] => {
        if (l === first)
          return [
            { ...l, part: 'answers', tree: 'last' },
            ...(sideBySide.recLine
              ? [
                  {
                    part: 'reason' as const,
                    text: sideBySide.recLine,
                    tone: 'muted' as const,
                    isOptionNote: true as const,
                  },
                ]
              : []),
          ]

        return l.optionId || l.isOptionNote ? [] : [l]
      })
    : withDropped(from, from.body)
  let end = titleEnd
  let isWarned = false
  const els = shown.map(l => {
    const isFirstAnswer = !isWarned && (l.optionId !== undefined || l.part === 'answers')
    const warning = isFirstAnswer ? warn(partPt(end, l.part), partPt('status', l.part), l.tree !== undefined) : null
    const above = warning ? 0 : partPt(end, l.part)
    isWarned ||= isFirstAnswer
    end = l.part
    const buttons = l.part === 'answers' ? answers : buttonOf(l.optionId)

    const line = l.from ? fromLineEl(l.from, above, p) : bodyLineEl(l, above, p.t, isSelected, buttons, p, isInert)

    return [...(warning ? [warning] : []), line]
  })

  return { els: addedLinesEls(from, shown, els, p, isInert), end, isWarned }
}

/**
 * `el` fading as a row changes form between settled and not settled: the lines under the title of the form it leaves,
 * or its mark, fade out, and those of the form it takes fade in (`swapMotion`).
 */
const swapFadeEl = (swap: SwapMotion | null, el: Element): Element =>
  swap ? el.opacity(swap.opacity).transition('opacity', { duration: swap.fadeMs, easing: 'ease-out' }) : el

/**
 * The fade of the trunk beside a wrapped title, and beside the line under it, while the row's form changes.
 * The trunk joins the panel's lines, which draw inside the form, so it shows no more than the panel does: a row whose
 * panel has not faded in when it changes form shows no trunk into the empty panel.
 */
const trunkSwapOf = (swap: SwapMotion | null, r: RowBlock, p: Paint): SwapMotion | null =>
  swap && { ...swap, opacity: swap.opacity * (p.fades.shownOf(panelId(r.id), p.now) ?? 1) }

/**
 * A row's panel: its body, its buttons or text field, and a status its buttons put under them, each `partGap` under
 * the part above. A closing row keeps the panel of its open form drawn, without clicks, while it fades, and a row that
 * changes form keeps the panel of the form it leaves, `shown`, while its lines fade. The panel's opacity glides as the
 * row opens or closes, and it reports its height, so a closing row's box can leave it out.
 */
function panelEl(
  r: RowBlock,
  shown: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  isLeaving: boolean,
  titleEnd: RowPart,
): Element[] {
  const from = m?.closing ?? shown
  const isInert = isLeaving || from !== r
  const actions = from.buttons.filter(b => !b.isOption && !(from.settled && isOnSettledLine(b)))
  const hasAnswers = from.buttons.some(b => b.isOption)
  const followsAnswers = hasAnswers && actions[0]?.emphasis !== 'quiet'
  const warn = (gap: number, gapBelow: number, isOnTree: boolean) => {
    if (!isWarningDrawn(from, m, p)) return null
    const line = (text: string) =>
      bodyLineEl({ part: 'status', text, tone: 'error' }, 0, p.t, r.isSelected).pb(gapBelow)
    const box = warningBoxEl(r.id, from.warning ?? null, p, line, from !== r)
    return rowWarningEl(box, gap, isOnTree ? trunkEl(0, null, p.t, r.isSelected) : null)
  }
  const body = bodyEls(from, r.isSelected, p, isInert, titleEnd, warn)
  const end: RowPart = from.field ? 'field' : actions.length > 0 ? 'buttons' : body.end
  const next = from.field ? 'field' : 'buttons'
  const warning =
    !body.isWarned && end !== body.end ? warn(partPt(body.end, next), partPt('status', next), false) : null
  const gapOf = (part: typeof next) => (warning ? 0 : partPt(body.end, part))
  const under = underEls(r, from, m, p, partPt(end, 'result'))
  const controlsKey = `row controls ${r.id}`
  const opening = controlsOpening(controlsKey, m?.field ?? null, p, isInert, under.length > 0)
  const firstControl = actions.length ? 'buttons' : 'field'
  const innerGap = (part: typeof next) => (under.length && part === firstControl ? 0 : gapOf(part))
  const controlsX = from.isAtEdge ? 0 : MARK_W
  const fieldRadius = isOnCards(p) ? FILL_RADIUS : BOX_RADIUS
  const endGap = under.length === 0 ? LINE_LEADING_PT : undefined
  const actionsEndGap = from.field ? undefined : endGap
  const controls = [
    ...(actions.length > 0
      ? [
          buttonsEl(
            actions,
            p,
            controlsX,
            isInert,
            followsAnswers,
            innerGap('buttons'),
            undefined,
            contentWidth(r, p),
            actionsEndGap,
          ),
        ]
      : []),
    ...(from.field
      ? [
          fieldEl(from.field, p, controlsX, isInert, opening, r.id, fieldRadius)
            .pt(innerGap('field'))
            .mb(endGap ?? 0),
        ]
      : []),
  ]
  const parts = [
    ...body.els,
    ...(warning ? [warning] : []),
    ...(under.length && controls.length
      ? [
          div()
            .pt(gapOf(firstControl))
            .child(fitEl(controlsKey, p, v_flex().py(CONTROL_REACH_PT).children(controls)).my(-CONTROL_REACH_PT)),
        ]
      : controls),
    ...under,
  ]
  if (parts.length === 0) return []
  const key = panelId(r.id)

  return [panelFadeEl(r, m, p, v_flex().id(key).on_size_change(p.sizeReport(key)).children(parts))]
}

/**
 * The status under a row's buttons, such as "Sending…". It fades in once the row's box is nearly open, and out while
 * the box holds, as `underMotion` says. A row drawn with no motion, as a tab's first draw, shows it at rest. The form a
 * row leaves as it changes form, `from`, fades its status out from the opacity it shows, while the row's box holds its
 * height, so a status still fading in, as Undo's "Sending…" when the row comes back, never shows whole. A status at rest
 * there fades out with the form's lines.
 */
function underEls(r: RowBlock, from: RowBlock, m: RowMotion | undefined, p: Paint, above: number): Element[] {
  const line = isStatusUnder(from) ? from.feedback : null
  const isLeftForm = from !== r
  const leaving = line && { line, opacity: 0, fadeMs: LEAVE_FADE_MS, startsAt: p.now }
  const atRest = line && { line, opacity: null, fadeMs: 0, startsAt: p.now }
  const isWithForm = m?.swap?.from === from && m.swap.isUnderAtRest
  const u = isLeftForm ? (isWithForm ? atRest : leaving) : m ? m.under : atRest
  if (!u?.line) return []
  const key = underId(r.id)
  const height = p.heights.get(key)
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0))

  return [
    bodyLineEl({ ...u.line, color: resultTintOf(r.id, u.line, p) }, above, p.t, r.isSelected)
      .id(key)
      .on_size_change(p.sizeReport(key))
      .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p)),
  ]
}
