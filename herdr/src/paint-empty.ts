import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { TITLE_END } from '../../core/view/empty-tab'
import { EMPTY_AREA, EMPTY_STATE_MAX_WIDTH_PT, EMPTY_TITLE } from '../../core/view/layout'
import { ENTER_FADE_MS, LEAVE_FADE_MS, enterDelayMs } from '../../core/view/row-motion'
import { HEIGHT_SPRING } from '../../core/view/springs'
import { underId } from './under-line'
import type { Block } from './blocks'
import { CONTROL_GAP, END_SPACE, INSIDE_GAP, MARK_W, TEXT, TEXT_PILL_PAD_X, colorOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { boxOpensAt, buttonEl, fadeEl, markEl } from './paint-parts'
import { RUNNING_MARK } from '../../core/view/help'
import { resultTintOf } from './paint-title-tint'
import { controlsOpening, fieldEl } from './paint-field'
import { fitEl, sizeEl, springBox } from './paint-space'
import { widthCopyEl } from './paint-width-copy'

/**
 * An empty tab's block, with its content in the middle of its area: the list's room, or over the projects a share of it
 * (`EMPTY_AREA`). The area grows where the content needs more, and glides when the projects come or go or its content
 * changes height. It is named for the list's room, so in a pane that changes height it takes its own at once.
 */
export function emptyEl(b: Extract<Block, { kind: 'empty' }>, p: Paint, isInert: boolean): Element {
  const key = contentKey(b)
  const room = p.listRoom ?? 0
  const least = b.isOverList ? Math.min(room, Math.max(room * EMPTY_AREA.share, EMPTY_AREA.leastPt)) : room
  const content = p.heights.get(key)
  const height = content === undefined || p.isAtOnce(key) ? undefined : Math.max(least, content + 2 * END_SPACE)

  return springBox(`area ${b.id} ${room}`, height)
    .items_center()
    .justify_center()
    .min_h(height === undefined ? least : 0)
    .p(END_SPACE)
    .child(
      fitEl(key, p, emptyContentEl(b, p, isInert))
        .w_full()
        .max_w(EMPTY_STATE_MAX_WIDTH_PT + 2 * TEXT_PILL_PAD_X),
    )
}

/** The buttons or the field under an empty tab's text, then how their press went. */
function underEls(b: Extract<Block, { kind: 'empty' }>, p: Paint, isInert: boolean): Element[] {
  const feedback = feedbackEls(b, p)
  const hasControls = (b.under?.buttons.length ?? 0) > 0 || b.under?.field != null
  if (!hasControls) return feedback
  const hasFeedback = feedback.length > 0
  const controls = controlsEl(b, p, isInert, hasFeedback)

  return [hasFeedback ? fitEl(`controls ${b.id}`, p, controls) : controls, ...feedback]
}

/** The key an empty tab's content measures under. */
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
 * The title, whose `titleEnd` fades as it goes while its room closes, so the words before it glide to the new centre with
 * the area they stand in. Each word is an element of its own, so a narrow pane breaks the line between any two.
 */
function titleEl({ id, empty, titleEnd }: Extract<Block, { kind: 'empty' }>, p: Paint): Element {
  const key = `title end ${id}`
  const width = p.heights.widthOf(key)
  const isShown = titleEnd !== ''
  const title = div().min_w(0).text_center().whitespace_normal().child(empty.title)
  if (!isShown && width === undefined) return title
  const fade = { duration: isShown ? ENTER_FADE_MS : LEAVE_FADE_MS, startsAt: p.now }
  const words = empty.title.split(/(?= )/)

  return h_flex()
    .min_w(0)
    .flex_wrap()
    .justify_center()
    .relative()
    .children(words.map(word => div().flex_none().child(word)))
    .child(widthCopyEl(`${key} copy`, key, TITLE_END, p))
    .child(
      div()
        .id(`${key} box`)
        .flex_none()
        .overflow_hidden()
        .whitespace_nowrap()
        .spring('width', HEIGHT_SPRING)
        .when(width !== undefined, e => e.w(isShown ? (width ?? 0) : 0))
        .child(fadeEl(div().id(key).child(TITLE_END), key, isShown ? 1 : 0, fade, p)),
    )
}

/**
 * The title with the running mark after it while the inbox checks the asks. Equal growing room on each side keeps the
 * title at the centre, and the room after it never narrows below the mark. Where the pane is too narrow for both, the
 * room before the title gives way first, so the title moves left before it wraps and the mark stays in view. The gap
 * before the mark sits inside its room, since padding on a growing box would widen that side.
 */
function titleWithMarkEl(title: Element, isRunning: boolean, p: Paint): Element {
  const mark = { text: isRunning ? RUNNING_MARK : '', tone: null, isRunning }

  return h_flex()
    .w_full()
    .child(div().flex_1().min_w(0))
    .child(title)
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
  const title = titleEl(b, p)
  const centred = (text: string, color = t.foreground) =>
    div().text_center().whitespace_normal().text_color(color).child(text)

  return v_flex()
    .w_full()
    .items_center()
    .gap(INSIDE_GAP)
    .child(
      div()
        .w_full()
        .text_size(Math.round(TEXT * EMPTY_TITLE.scale))
        .line_height(`${EMPTY_TITLE.linePt}px`)
        .font_weight(EMPTY_TITLE.weight)
        .text_color(t.foreground)
        .child(b.titleMark ? titleWithMarkEl(title, b.titleMark.isRunning, p) : h_flex().justify_center().child(title)),
    )
    .when(empty.hint !== null, e => e.child(centred(empty.hint ?? '', t.muted)))
    .when(under?.text != null, e => e.child(centred(under?.text ?? '').pt(CONTROL_GAP)))
    .children(underEls(b, p, isInert))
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
