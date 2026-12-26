import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { EMPTY_STATE_MAX_WIDTH_PT } from '../../core/view/layout'
import { enterDelayMs } from '../../core/view/row-motion'
import { underId } from './under-line'
import type { Block } from './blocks'
import { CONTROL_GAP, END_SPACE, INSIDE_GAP, MARK_W, colorOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { boxOpensAt, buttonEl, fadeEl, markEl } from './paint-parts'
import { RUNNING_MARK } from '../../core/view/help'
import { resultTintOf } from './paint-title-tint'
import { controlsOpening, fieldEl } from './paint-field'
import { fitEl, sizeEl } from './paint-space'
import { nextLineEl } from './paint-next-line'

/**
 * An empty tab's block, centred across and, at least as tall as the list's room, centred down it too. Its content sits
 * in a box at its measured height, so when the goal's field opens or closes the box glides and the centred content
 * moves with it.
 */
export function emptyEl(b: Extract<Block, { kind: 'empty' }>, p: Paint, isInert: boolean): Element {
  const content = h_flex()
    .w_full()
    .justify_center()
    .child(emptyContentEl(b, p, isInert))

  return v_flex()
    .justify_center()
    .when(p.listRoom !== null, e => e.min_h(p.listRoom ?? 0))
    .p(END_SPACE)
    .child(fitEl(contentKey(b), p, content))
}

const contentKey = (b: Extract<Block, { kind: 'empty' }>): string => `${b.id} content`

/**
 * The buttons under an empty tab's text, or the goal's field in their place. The field is measured under one key that
 * reads 0 while no field is drawn, so a field that has not measured yet is one that just opened, and its buttons wait
 * for the box to open, as the goal page's do. In a draw that takes heights at once, such as the tab's first, nothing
 * opens, and they show at once. The measured box leads, so the field opens where it was. Its fades take the block's
 * id, since `HeldFades` keeps a fade by name and gpui-kit by element id, and the goal page's own field, which can enter
 * as this block leaves, must start from its own opacity rather than this one's.
 */
function controlsEl(b: Extract<Block, { kind: 'empty' }>, p: Paint, isInert: boolean, hasFeedback: boolean): Element {
  const key = `${b.id} field`
  const field = b.under?.field ?? null
  const buttons = b.under?.buttons ?? []
  const height = p.heights.get(key) ?? 0
  const opening = {
    isOpen: height > 0 || p.isAtOnce(contentKey(b)),
    startsAt: boxOpensAt(p, key, height, enterDelayMs(height)),
  }
  const fieldBox = field
    ? div()
        .w_full()
        .pt(CONTROL_GAP)
        .child(
          fieldEl(
            field,
            p,
            0,
            isInert,
            hasFeedback ? controlsOpening(`controls ${b.id}`, opening, p, isInert) : opening,
            b.id,
          ),
        )
    : div()

  return v_flex()
    .w_full()
    .items_center()
    .child(sizeEl(key, p, fieldBox).w_full())
    .when(buttons.length > 0, e =>
      e.child(
        h_flex()
          .flex_wrap()
          .justify_center()
          .gap(CONTROL_GAP)
          .pt(CONTROL_GAP)
          .children(buttons.map(x => buttonEl(x, p, isInert))),
      ),
    )
}

/**
 * The title with the running mark after it while the inbox checks the asks. Equal growing room on each side keeps the
 * title at the centre, and the room after it never narrows below the mark. Where the pane is too narrow for both, the
 * room before the title gives way first, so the title moves left before it wraps and the mark stays in view. The gap
 * before the mark sits inside its room, since padding on a growing box would widen that side.
 */
function titleWithMarkEl(title: string, isRunning: boolean, p: Paint): Element {
  const mark = { text: isRunning ? RUNNING_MARK : '', tone: null, isRunning }

  return h_flex()
    .w_full()
    .child(div().flex_1().min_w(0))
    .child(div().min_w(0).text_center().whitespace_normal().text_color(p.t.foreground).font_semibold().child(title))
    .child(
      div()
        .flex_1()
        .min_w(CONTROL_GAP + MARK_W)
        .child(div().pl(CONTROL_GAP).child(markEl(mark, p.t))),
    )
}

function emptyContentEl(b: Extract<Block, { kind: 'empty' }>, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { empty, under } = b
  const feedback = feedbackEls(b, p)
  const centred = (text: string, color = t.foreground) =>
    div().text_center().whitespace_normal().text_color(color).child(text)

  return v_flex()
    .items_center()
    .min_w(0)
    .max_w(EMPTY_STATE_MAX_WIDTH_PT)
    .gap(INSIDE_GAP)
    .child(b.titleMark ? titleWithMarkEl(empty.title, b.titleMark.isRunning, p) : centred(empty.title).font_semibold())
    .when(empty.hint !== null, e => e.child(centred(empty.hint ?? '', t.muted)))
    .when(under?.text != null, e => e.child(centred(under?.text ?? '').pt(CONTROL_GAP)))
    .when((under?.buttons.length ?? 0) > 0 || under?.field != null, e =>
      e.child(
        feedback.length
          ? fitEl(`controls ${b.id}`, p, controlsEl(b, p, isInert, true))
          : controlsEl(b, p, isInert, false),
      ),
    )
    .children(feedback)
    .children(p.next ? [nextLineEl(b.id, p.next, p, isInert)] : [])
}

/**
 * The line under the goal's button, as "Sending…", as `stepUnder` moves it: faint from the draw that brings it, then
 * fading in once the content's box, which grows to take it, is nearly open, and fading out while that box holds. A
 * block drawn with no motion, or in a draw that takes heights at once, as a tab's first, shows it at rest.
 */
function feedbackEls(b: Extract<Block, { kind: 'empty' }>, p: Paint): Element[] {
  const feedback = b.under?.feedback ?? null
  const m = p.motion.get(b.id)
  const atRest = feedback && { line: feedback, opacity: null, fadeMs: 0, startsAt: p.now }
  const u = m && !p.isAtOnce(contentKey(b)) ? m.under : atRest
  if (!u) return []
  const key = underId(b.id)
  const height = p.heights.get(key)
  const startsAt = u.startsAt ?? boxOpensAt(p, key, height, enterDelayMs(height ?? 0))

  return [
    div()
      .id(key)
      .text_center()
      .whitespace_normal()
      .text_color(resultTintOf(b.under?.id ?? b.id, u.line, p) ?? colorOf(p.t, u.line.tone))
      .pt(CONTROL_GAP)
      .on_size_change(p.sizeReport(key))
      .child(u.line.text)
      .when(u.opacity !== null, e => fadeEl(e, key, u.opacity ?? 1, { duration: u.fadeMs, startsAt }, p)),
  ]
}
