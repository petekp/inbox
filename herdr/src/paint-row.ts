import { div } from 'gpui-kit'
import type { Color, Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import {
  ANSWER_REACH_PT,
  CONTROL_REACH_PT,
  LINE_LEADING_PT,
  OPEN_TRUNK_TOP_PT,
  WIDEST_AGES,
} from '../../core/view/layout'
import { HELD_STEP_LINES } from '../../core/view/projects-page'
import { partPt } from '../../core/view/row-parts'
import { DOT } from '../../core/view/rows'
import type { RowPart } from '../../core/view/row-parts'
import { ENTER_FADE_MS, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { BodyLine, Field, RowBlock } from './blocks'
import {
  BOX_RADIUS,
  INSET,
  LINE_HEIGHT,
  MARK_W,
  hoverFillOf,
  pressedFillOf,
  pressedOverOf,
  selectedFillOf,
} from './paint-theme'
import type { Paint } from './paint-theme'
import { controlsOpening, fieldEl } from './paint-field'
import { boxOpensAt, buttonsEl, fadeEl, markEl } from './paint-parts'
import { isStatusUnder } from './held-line'
import { underId } from './under-line'
import type { RowMotion } from './motion'
import type { SwapMotion } from './form-swap'
import { ROW_FILL } from './paint-frame'
import { padOf } from './paint-gaps'
import { fitEl, sizeEl, titleEl } from './paint-space'
import { panelId, restId, widestAgeKey, widestWordKey } from './heights'
import { markTintOf, resultTintOf, titleColorOf } from './paint-title-tint'
import { titleTextEl } from './paint-title-text'
import { shortTitleOf } from './title-cut'
import { addedLinesEls, titleLineEls, undoLineEls } from './paint-row-lines'
import { undoOf } from './undo-left'
import { withDropped } from './body-lines'
import {
  branchEls,
  branchLines,
  connectorColor,
  controlBranchEls,
  fieldBranchEl,
  isSideBySide,
  trunkEl,
} from './paint-tree'
import { ownPressEl } from './paint-guard'
import { bodyLineEl } from './paint-body-line'
import { fromLineEl } from './paint-from-line'
import { leadEl } from './paint-lead'
import { panelFadeEl } from './paint-panel-fade'
import { isWarningDrawn, rowWarningEl, warningBoxEl } from './paint-warning'
import { widthCopyEl } from './paint-width-copy'
import { contentWidth, partX, rowColumns, rowStep } from './row-columns'
import type { RowColumns } from './row-columns'

/** Paints a row block: its title, any lines under its title, and its panel. */
export function rowEl(r: RowBlock, p: Paint): Element {
  const { t } = p
  const m = p.motion.get(r.id)
  const isInert = m?.state === 'leaving' || m?.blockSwap?.isOut === true
  const isOpen = isOpenRow(r)
  const isPressable = r.isSelectable && !isInert
  const swap = m?.swap ?? null
  const shown = swap?.from ?? r
  const x = rowColumns(r, p)
  const mark = markEl(shown.mark, t, markTintOf(shown, p)).id(`mark ${r.id}`)
  const widestAge = shown.age === null ? undefined : p.heights.widthOf(widestAgeKey(r.id))
  const ageFit = ageFitOf(r, shown, widestAge, p)
  const shownMark = swap?.isMarkFaded ? swapFadeEl(swap, mark) : mark
  const isAgeUnder = ageFit === 'under'
  const under = [...sourceEls(r, shown, swap, p), ...(isAgeUnder ? ageEls(r, shown, swap, p, null) : [])]
  const beside = isAgeUnder ? [] : ageEls(r, shown, swap, p, widestAge ?? 0)
  const fill = ROW_FILL
  const isMeasuring = ageFit === 'measuring'
  const line = h_flex()
    .id(`title ${r.id}`)
    .items_start()
    .when(!r.isAtEdge, e => e.child(r.lead ? div().flex_none().w(MARK_W) : shownMark))
    .child(titleBoxEl(r, unseenWhile(isMeasuring, titleTextEl(r, p, titleColorOf(r, p)))))
    .when(ageFit !== null, e => e.child(widestWordEl(r, p)))
    .when(shown.age !== null, e => e.child(widestAgeEl(r, p)))
    .children(beside.map(a => unseenWhile(isMeasuring, a)))
  const sourceLine =
    under.length > 0 ? h_flex().id(`source line ${r.id}`).relative().min_w(0).pl(x.text).children(under) : null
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
    .when(isPressable && !isOpen && r.lead !== undefined, e => e.accessibility_label(r.lead?.label ?? ''))
    .when(isPressable, e =>
      e
        .when(!r.isSelected, h => h.hover(s => s.bg(hoverFillOf(t))))
        .active(s => s.bg(r.isSelected ? pressedOverOf(t, selectedFillOf(t)) : pressedFillOf(t)))
        .on_click((e, cx) => {
          const isFold = isOpen || r.isCollapsed === true
          if (p.takesClick(e, r.id)) p.turnRow(r.id, { isOpen, isAll: isFold && e.modifiers.alt }, cx)
        }),
    )
    .children(r.lead ? [leadEl(r, r.lead, shownMark, p)] : [])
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
  const word = p.heights.widthOf(widestWordKey(r.id))
  const isOneLine = !isOpenRow(r) && shortTitleOf(r, p.heights).isOneLine
  if (word === undefined || widestAge === undefined) return isOneLine ? null : 'measuring'
  const titleRoom = contentWidth(r, p) - rowColumns(r, p).text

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
 * The source of a row, muted, on the line under its title. A session's name keeps to one line. A step it
 * holds up wraps, to `HELD_STEP_LINES` lines while the row is closed.
 */
function sourceEls(r: RowBlock, shown: RowBlock, swap: SwapMotion | null, p: Paint): Element[] {
  const { source, opens } = shown
  if (source === undefined) return []
  const opensSession = opens !== undefined && !shown.isPlainSource
  const isWrapped = shown.isPlainSource === true
  const el = div()
    .id(`source ${r.id}`)
    .flex_shrink_1()
    .min_w(0)
    .when(!isWrapped, e => e.truncate())
    .when(isWrapped, e => e.whitespace_normal())
    .when(isWrapped && !isOpenRow(r), e => e.max_h(HELD_STEP_LINES * LINE_HEIGHT).overflow_hidden())
    .text_color(p.t.muted)
    .when(opensSession, e =>
      ownPressEl(e, p)
        .hover(s => s.text_color(p.t.foreground))
        .active(s => s.text_color(p.t.foreground))
        .on_click((e, cx) => {
          cx.stop_propagation()
          if (p.takesClick(e, null) && opens !== undefined) p.open(opens, cx)
        }),
    )
    .child(source)

  return [ageSwappedEl(swap, el)]
}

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
 * A row's body lines, each `partGap` under the part above, from `titleEnd`, the title's last part. Answers that
 * `isSideBySide` lets share the first answer's line, with the recommendation's reason on one line under them in place of
 * each answer's note. The stopped warning's box, from `warn`, goes above the answers. The connector starts
 * `OPEN_TRUNK_TOP_PT` under the text above the first of them, passes every line after it, and ends at the last branch
 * unless controls follow (`hasControls`). Returns the lines, the last part they draw and whether they hold the
 * warning's box.
 */
function bodyEls(
  from: RowBlock,
  isSelected: boolean,
  p: Paint,
  x: RowColumns,
  isInert: boolean,
  titleEnd: RowPart,
  warn: (gap: number, gapBelow: number, isOverAnswers: boolean) => Element | null,
  hasControls: boolean,
  color: Color,
): { els: Element[]; end: RowPart; isWarned: boolean } {
  const sideBySide = isSideBySide(from, p, x) ? from.sideBySide : null
  const first = from.body.find(l => l.optionIds)
  const shown: BodyLine[] = sideBySide
    ? from.body.flatMap((l): BodyLine[] => {
        if (l === first)
          return [
            { ...l, part: 'answers', optionIds: sideBySide.optionIds },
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

        return l.optionIds || l.isOptionNote ? [] : [l]
      })
    : withDropped(from, from.body)
  const connectorEnd = hasControls ? shown.length : shown.findLastIndex(l => l.optionIds)
  let end = titleEnd
  let isWarned = false
  const els = shown.map((l, n) => {
    const { optionIds } = l
    const isFirstAnswer = !isWarned && optionIds !== undefined
    const isOnTrunk = isWarned && n < connectorEnd
    const warning = isFirstAnswer ? warn(partPt(end, l.part), partPt('status', l.part), true) : null
    const above = warning ? 0 : partPt(end, l.part)
    const trunkTop = isFirstAnswer && !warning ? OPEN_TRUNK_TOP_PT : 0
    isWarned ||= isFirstAnswer
    end = l.part
    if (l.from) return [fromLineEl(l.from, above, p, x)]
    if (!optionIds) {
      const trunk = isOnTrunk ? trunkEl(x, color, 0, null) : null

      return [bodyLineEl({ ...l, trunk }, above, p, x, isSelected)]
    }
    const buttons = from.buttons.filter(b => optionIds.includes(b.id))
    const lines = from.connector === 'results' ? branchLines(buttons, p, x) : [buttons]
    const place = {
      above,
      between: partPt('answers', 'answers'),
      trunkTop,
      isEnd: n === connectorEnd,
      color,
      isInert,
      reach: l.part === 'answer' ? ANSWER_REACH_PT : CONTROL_REACH_PT,
    }

    return [...(warning ? [warning] : []), ...branchEls(lines, place, p, x)]
  })

  return { els: addedLinesEls(from, shown, els, p, isInert), end, isWarned }
}

/**
 * `el` fading as a row changes form between settled and not settled: the lines under the title of the form it leaves,
 * or its mark, fade out, and those of the form it takes fade in (`swapMotion`).
 */
const swapFadeEl = (swap: SwapMotion | null, el: Element): Element =>
  swap ? el.opacity(swap.opacity).transition('opacity', { duration: swap.fadeMs, easing: 'ease-out' }) : el

function replyField(row: RowBlock, p: Paint, isInert: boolean) {
  const { field } = row
  const pending = row.feedback?.pendingReply
  if (!field || !pending || p.input(field.rowId, isInert)?.value().trim() !== pending) return field
  const buttons = field.buttons.map(b => (b.does.is === 'send' ? { ...b, isOut: true } : b))

  return { ...field, buttons }
}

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
  columns: RowColumns,
  isLeaving: boolean,
  titleEnd: RowPart,
): Element[] {
  const from = m?.closing ?? shown
  const x: RowColumns = { ...columns, connector: from.connector ?? null }
  const isConnected = x.connector !== null
  const color = connectorColor(p.t, r.isSelected)
  const controlsTrunkTop = from.body.some(l => l.optionIds) ? 0 : OPEN_TRUNK_TOP_PT
  const isInert = isLeaving || from !== r
  const actions = from.buttons.filter(b => !b.isOption && b !== undoOf(from))
  const warn = (gap: number, gapBelow: number, isOverAnswers: boolean) => {
    if (!isWarningDrawn(from, m, p)) return null
    const line = (text: string) =>
      bodyLineEl({ part: 'status', text, tone: 'error' }, 0, p, x, r.isSelected).pb(gapBelow)
    const box = warningBoxEl(r.id, from.warning ?? null, p, line, from !== r)
    return rowWarningEl(box, gap, isOverAnswers ? trunkEl(x, color, OPEN_TRUNK_TOP_PT, null) : null)
  }
  const hasControls = actions.length > 0 || from.field !== null
  const body = bodyEls(from, r.isSelected, p, x, isInert, titleEnd, warn, hasControls, color)
  const end: RowPart = from.field ? 'field' : actions.length > 0 ? 'buttons' : body.end
  const next = from.field ? 'field' : 'buttons'
  const warning =
    !body.isWarned && end !== body.end ? warn(partPt(body.end, next), partPt('status', next), false) : null
  const gapOf = (part: typeof next) => (warning ? 0 : partPt(body.end, part))
  const under = underEls(r, from, m, p, x, end)
  const controlsKey = `row controls ${r.id}`
  const opening = controlsOpening(controlsKey, m?.field ?? null, p, isInert, under.length > 0)
  const firstControl = actions.length ? 'buttons' : 'field'
  const innerGap = (part: typeof next) => (under.length && part === firstControl ? 0 : gapOf(part))
  const placeOf = (part: typeof next) => ({
    above: innerGap(part),
    trunkTop: under.length ? 0 : controlsTrunkTop,
    color,
  })
  const field = replyField(from, p, isInert)
  const endGap = under.length === 0 ? LINE_LEADING_PT : undefined
  const actionsEndGap = from.field ? undefined : endGap
  const buttonLines = () =>
    isConnected
      ? controlBranchEls(actions, { ...placeOf('buttons'), endGap: actionsEndGap ?? 0 }, p, x, isInert)
      : [
          buttonsEl(
            actions,
            p,
            partX('buttons', x),
            isInert,
            innerGap('buttons'),
            undefined,
            contentWidth(r, p),
            actionsEndGap,
          ),
        ]
  const fieldLines = (f: Field) => {
    const el = fieldEl(f, p, partX('field', x), isInert, opening, r.id, BOX_RADIUS)

    return (isConnected ? fieldBranchEl(el, placeOf('field'), x) : el.pt(innerGap('field'))).mb(endGap ?? 0)
  }
  const controls = [...(actions.length > 0 ? buttonLines() : []), ...(field ? [fieldLines(field)] : [])]
  const parts = [
    ...body.els,
    ...(warning ? [warning] : []),
    ...(under.length && controls.length
      ? [
          div()
            .relative()
            .pt(gapOf(firstControl))
            .children(isConnected ? [trunkEl(x, color, controlsTrunkTop, gapOf(firstControl) - controlsTrunkTop)] : [])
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
function underEls(
  r: RowBlock,
  from: RowBlock,
  m: RowMotion | undefined,
  p: Paint,
  x: RowColumns,
  above: RowPart,
): Element[] {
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

  const color = resultTintOf(r.id, u.line, p)

  return [
    bodyLineEl({ ...u.line, part: 'result', color }, partPt(above, 'result'), p, x, r.isSelected)
      .id(key)
      .on_size_change(p.sizeReport(key))
      .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p)),
  ]
}
