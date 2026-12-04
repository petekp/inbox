import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { partPt } from '../../core/view/row-parts'
import type { RowPart } from '../../core/view/row-parts'
import { LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { isOpenRow } from './blocks'
import type { Block, BodyLine, Button, LineBlock, PrBlock, RowBlock } from './blocks'
import {
  CONTROL_GAP,
  EDGE,
  INSET,
  INSIDE_GAP,
  LINE_HEIGHT,
  LIST_GAP,
  MARK_W,
  NEST,
  SEP,
  TEXT_X,
  colorOf,
  faintOf,
} from './paint-theme'
import { controlsOpening, fieldEl } from './paint-field'
import { emptyEl } from './paint-empty'
import { boxOpensAt, buttonEl, buttonsEl, fadeEl, lineEl, markEl, nestedEl } from './paint-parts'
import { foldChevronEl } from './paint-chevron'
import { isStatusUnder } from './held-line'
import { underId } from './under-line'
import { labelEl, statusEl, statusPartEl } from './paint-status-line'
import type { RowMotion } from './motion'
import type { SwapMotion } from './form-swap'
import { contentBoxId, fitEl, padOf, sizeEl, titleEl } from './paint-space'
import { isRowHoverable } from './paint-highlight'
import { panelId, prHeadId, restId } from './heights'
import { prStatusEl, prTailEls } from './paint-pr-status'
import type { PrLine } from './pr-status'
import type { Paint, Theme } from './paint-theme'
import { bannerEl, bannerFillOf } from './paint-chrome'
import { markTintOf, titleColorOf } from './paint-title-tint'
import { titleTextEl } from './paint-title-text'
import { addedLinesEls, titleLineEls } from './paint-row-lines'
import { withDropped } from './body-lines'
import { noteEl, ruleEl } from './paint-notes'
import { partedEl } from './paint-parted'
import { NO_BREAK_SPACE, feedbackEl, wordEls } from './paint-text'
import { isSideBySide, trunkEl } from './paint-tree'
import { bodyLineEl } from './paint-body-line'
import { panelFadeEl } from './paint-panel-fade'
import { isWarningDrawn, rowWarningEl, warningBoxEl } from './paint-warning'
import { countFade } from './count-left'
import type { CountLeft } from './count-left'

function rowEl(r: RowBlock, p: Paint): Element {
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
  const trunk = trunkEl(LINE_HEIGHT, null, t, r.isSelected).id(`trunk ${r.id}`)
  const line = h_flex()
    .id(`title ${r.id}`)
    .items_start()
    .when(isPressable && isOpen, e => e.on_click((e, cx) => p.collapse(r.id, true, cx, e.modifiers.alt)))
    .when(hasTree, e =>
      e
        .relative()
        .child(isTrunkFadingWithForm ? swapFadeEl(trunkSwapOf(swap, r, p), trunk) : panelFadeEl(r, m, p, trunk)),
    )
    .child(swap?.isMarkFaded ? swapFadeEl(swap, mark) : mark)
    .child(titleTextEl(r, p, titleColorOf(r, p)))
    .when(shown.age !== null, e => {
      const age = div()
        .id(`age ${r.id}`)
        .flex_none()
        .ml(INSET)
        .text_color(faintOf(t, r.isSelected ? t.selected : t.background))
        .child(shown.age ?? '')
      return e.child(swap?.isAgeSwapped ? swapFadeEl(swap, age) : age)
    })
  const { lines, over } = titleLineEls(
    r,
    shown,
    m,
    p,
    (l, n) => {
      const el = bodyLineEl(l, partPt(n === 0 ? 'title' : 'titleStatus', 'titleStatus'), t, r.isSelected)
      return l.isHidden ? el.opacity(0) : el
    },
    n => (hasTree ? panelFadeEl(r, m, p, trunkEl(0, null, t, r.isSelected).id(`trunk ${r.id} ${n}`)) : null),
    el => panelFadeEl(r, m, p, el),
  )
  const titleEnd: RowPart = lines.length > 0 ? 'titleStatus' : 'title'

  return v_flex()
    .id(`row ${r.id}`)
    .pl(EDGE + r.depth * NEST)
    .pr(EDGE)
    .py(padOf(r))
    .when(isRowHoverable(r, m), e =>
      e
        .when(!r.isSelected, h => h.hover(s => s.bg(t.hover)))
        .on_click((e, cx) => (r.isCollapsed ? p.collapse(r.id, false, cx, e.modifiers.alt) : p.select(r.id, cx))),
    )
    .child(titleEl(r, p, line))
    .child(
      sizeEl(
        restId(r.id),
        p,
        v_flex()
          .id(`form ${r.id}`)
          .when(swap !== null, e => swapFadeEl(swap, e))
          .children(lines)
          .children(over)
          .children(panelEl(r, shown, m, p, isInert, titleEnd)),
      ),
    )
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

    return [...(warning ? [warning] : []), bodyLineEl(l, above, p.t, isSelected, buttons, p, isInert)]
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
 * The fade of the trunk beside a wrapped title while the row's form changes. The trunk joins the panel's lines, which
 * draw inside the form, so it shows no more than the panel does: a row whose panel has not faded in when it changes
 * form shows no trunk into the empty panel.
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
  const actions = from.buttons.filter(b => !b.isOption)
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
  const controls = [
    ...(actions.length > 0 ? [buttonsEl(actions, p, MARK_W, isInert, followsAnswers, innerGap('buttons'))] : []),
    ...(from.field ? [fieldEl(from.field, p, MARK_W, isInert, opening).pt(innerGap('field'))] : []),
  ]
  const parts = [
    ...body.els,
    ...(warning ? [warning] : []),
    ...(under.length && controls.length
      ? [
          div()
            .pt(gapOf(firstControl))
            .child(fitEl(controlsKey, p, v_flex().children(controls))),
        ]
      : controls),
    ...under,
  ]
  if (parts.length === 0) return []
  const key = panelId(r.id)

  return [
    panelFadeEl(
      r,
      m,
      p,
      v_flex()
        .id(key)
        .on_size_change((size, cx) => p.measure(key, size, cx))
        .children(parts),
    ),
  ]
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
    bodyLineEl(u.line, above, p.t, r.isSelected)
      .id(key)
      .on_size_change((size, cx) => p.measure(key, size, cx))
      .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p)),
  ]
}

/**
 * A PR's title, with its number muted at the line's right end, then where it stands and
 * its buttons. In a narrow pane the number leads the status line instead, so the title keeps its width.
 */
function prEl(b: PrBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const title = h_flex()
    .items_start()
    .child(div().flex_1().min_w(0).font_semibold().whitespace_normal().child(b.title))
    .when(!p.isNarrow, e => e.child(div().flex_none().ml(INSET).text_color(t.muted).child(b.number)))
  const statusParts = (l: PrLine) => [
    ...(p.isNarrow ? [div().flex_none().text_color(t.muted).child(b.number)] : []),
    ...(l.status ? [statusPartEl(l.status.text).text_color(colorOf(t, l.status.tone))] : []),
    ...l.unlisted.map(u => statusPartEl(u).text_color(t.muted)),
  ]
  const tail = prTailEls(b, p, {
    error: text => lineEl(text, t.ansi1, 0),
    buttons: (buttons, isGoing, shown) =>
      buttonsEl(buttons, p, 0, x => isInert || isGoing(x), false, CONTROL_GAP, shown),
    result: f => feedbackEl(f, t),
  })
  const warning = warningBoxEl(b.id, b.warning, p, text => lineEl(text, colorOf(t, 'error'), 0).pt(CONTROL_GAP))

  return v_flex()
    .pl(EDGE)
    .pr(EDGE)
    .child(sizeEl(prHeadId(b.id), p, title))
    .child(
      prStatusEl(b, p, l =>
        div()
          .pt(INSIDE_GAP)
          .child(partedEl(statusParts(l), t.muted)),
      ),
    )
    .children([...tail.slice(0, 1), warning, ...tail.slice(1)])
}

/** A line of text with its buttons after it, under the stopped warning when it has one. */
function textLineEl(b: LineBlock, p: Paint, isInert: boolean): Element {
  const { t } = p

  return v_flex()
    .pl(EDGE)
    .pr(EDGE)
    .child(warningBoxEl(b.id, b.warning ?? null, p, text => lineEl(text, colorOf(t, 'error'), 0).pb(LIST_GAP)))
    .child(
      h_flex()
        .gap(CONTROL_GAP)
        .items_center()
        .child(
          div()
            .flex_1()
            .min_w(0)
            .whitespace_normal()
            .child(b.text ?? ''),
        )
        .when(b.buttons.length > 0, e =>
          e.child(
            h_flex()
              .flex_none()
              .gap(CONTROL_GAP)
              .children(b.buttons.map(x => buttonEl(x, p, isInert))),
          ),
        ),
    )
    .when(b.under !== null, e => e.child(lineEl(b.under ?? '', t.muted, 0)))
    .when(b.feedback !== null, e => e.child(feedbackEl(b.feedback!, t)))
}

/**
 * A heading's count after its text. A count that goes fades out over `LEAVE_FADE_MS` from the draw after it went, so
 * it never drops in one frame, and one that comes back while it fades out fades back in from where it is.
 */
function countEls(b: Extract<Block, { kind: 'heading' }>, left: CountLeft | null, p: Paint): Element[] {
  const fade = countFade(b.count, left, p.now)
  if (fade === null) return []
  const name = `count ${b.id}`
  const el = div().id(name).text_color(p.t.muted).child(`${SEP}${fade.count}`)

  return [fadeEl(el, name, fade.opacity, fade, p)]
}

/** A group's heading. A marked one hangs its mark in the mark column, with its text where its rows' text starts. One with no mark starts at the edge, where its rows' marks do. A label heading draws as `labelEl` gives it. */
function headingEl(b: Extract<Block, { kind: 'heading' }>, p: Paint, isInert: boolean): Element {
  if (b.isLabel) return labelEl(b, p, isInert)
  const { t } = p
  const buttons = h_flex()
    .flex_none()
    .gap(CONTROL_GAP)
    .items_center()
    .children(b.buttons.map(x => buttonEl(x, p, isInert)))

  return h_flex()
    .pl(EDGE)
    .pr(EDGE)
    .items_center()
    .when(b.mark !== null, e => e.child(markEl(b.mark, t)))
    .child(div().min_w(0).whitespace_normal().font_semibold().child(b.text))
    .children(countEls(b, p.motion.get(b.id)?.countLeft ?? null, p))
    .child(div().flex_1())
    .when(b.aside !== undefined, e =>
      e.child(
        div()
          .flex_none()
          .ml(INSET)
          .font_family(p.mono)
          .text_color(t.muted)
          .child(b.aside ?? ''),
      ),
    )
    .child(buttons)
}

/** Other work's counts: the label, then each mark in its tone with its count, as parts so a count stays with its mark. */
const countsEl = (counts: NonNullable<Extract<Block, { kind: 'fold' }>['counts']>, t: Theme): Element => {
  const items = counts.items.map(c =>
    h_flex()
      .flex_none()
      .children([
        div().flex_none().text_color(colorOf(t, c.mark.tone)).child(c.mark.text),
        statusPartEl(`${NO_BREAK_SPACE}${c.text}`).text_color(t.muted),
      ]),
  )
  const [first, ...rest] = items
  const head = h_flex()
    .flex_wrap()
    .min_w(0)
    .children([...wordEls(counts.label, t.muted), ...(first ? [first] : [])])

  return partedEl([head, ...rest], t.muted)
}

function foldEl(b: Extract<Block, { kind: 'fold' | 'more' }>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const press: Button = {
    id: b.id,
    label: b.text,
    emphasis: 'quiet',
    isOut: false,
    hotkey: null,
    does: { is: 'view', change: b.change },
  }
  const fold = b.kind === 'fold' ? b : null
  const mark = fold?.mark

  return nestedEl(h_flex().id(`fold ${b.id}`), mark === undefined ? b.depth : 0)
    .pl(mark === undefined && fold?.isAtEdge !== true ? TEXT_X : EDGE)
    .py(padOf(b))
    .items_start()
    .text_color(fold?.level === 'faint' ? faintOf(t) : t.muted)
    .accessibility_label(b.text)
    .when(!isInert, e => e.on_click((e, cx) => p.press(press, cx, e.modifiers.alt)))
    .when(mark !== undefined, e => e.child(markEl(mark ?? null, t)))
    .child(fold?.counts ? countsEl(fold.counts, t) : div().min_w(0).whitespace_normal().child(b.text))
    .when(fold !== null, e =>
      e.child(foldChevronEl(t, { isOpen: fold?.isOpen ?? false, isLive: !isInert, level: fold?.level ?? 'muted' })),
    )
}

/**
 * A rule from edge to edge, between two groups or two PRs, so the marks of the group below sit inside the break. A
 * labelled one starts its label where text after a mark starts.
 */
export function blockEl(b: Block, p: Paint): Element {
  const { t } = p
  const m = p.motion.get(b.id)
  const isLeaving = m?.state === 'leaving'
  const isInert = isLeaving || (m?.blockSwap?.isOut === true && m.blockSwap.parts === null)
  if (b.kind === 'row') return rowEl(b, p)
  if (b.kind === 'status') return statusEl(b, p, isLeaving)
  if (b.kind === 'pr') return prEl(b, p, isInert)
  if (b.kind === 'line') return textLineEl(b, p, isInert)
  if (b.kind === 'heading') return headingEl(b, p, isInert)
  if (b.kind === 'empty') return emptyEl(b, p, isInert)
  if (b.kind === 'fold' || b.kind === 'more') return foldEl(b, p, isInert)
  if (b.kind === 'rule') return ruleEl(b, t)
  if (b.kind === 'field') {
    const isShownAsOpening = m?.state === 'entering' && m.box !== null && m.fadeMs === 0
    const keepsButtonsFade = isLeaving ? { isOpen: true, startsAt: p.now } : null
    const height = p.heights.get(b.id)
    const startsAt = (p.boxes.at(contentBoxId(b.id, m)) ?? p.now) + enterDelayMs(height ?? 0)
    const opening = isShownAsOpening ? { isOpen: m.box === 'open' && height !== undefined, startsAt } : keepsButtonsFade

    return div()
      .pl(b.isAtEdge ? EDGE : TEXT_X)
      .pr(EDGE)
      .child(fieldEl(b.field, p, 0, isLeaving, opening))
  }
  if (b.kind === 'note')
    return noteEl(
      b,
      t,
      (b.buttons ?? []).map(x => buttonEl(x, p, isLeaving)),
    )
  if (b.kind === 'caption') return div().pl(EDGE).pr(EDGE).text_color(t.muted).child(b.text)
  if (b.kind === 'banner')
    return bannerEl(
      b.banner,
      t,
      b.buttons.map(x => buttonEl(x, p, isLeaving, false, bannerFillOf(b.banner, t))),
      b.feedback ? feedbackEl(b.feedback, t) : null,
      b.after,
    )

  return div()
}
