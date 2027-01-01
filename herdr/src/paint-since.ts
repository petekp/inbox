import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { foldOf } from './fold-all'
import type { SinceBlock, SinceChoice } from './since-block'
import { enterDelayMs } from '../../core/view/row-motion'
import { partsOf } from './paint-status-line'
import { fieldEl } from './paint-field'
import { lineInsetOf } from './paint-notes'
import { boxOpensAt, buttonsEl, markEl, slidEl } from './paint-parts'
import { sizeEl } from './paint-space'
import { foldChevronEl } from './paint-chevron'
import { feedbackEl, wordEls } from './paint-text'
import { CONTROL_GAP, FILL_RADIUS, ITEM_GAP, LIST_GAP, SMALL_GAP, pressedFillOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'

/** A choice the agent made alone, and then its reason, muted. */
const choiceTextEl = ({ text, why }: SinceChoice, t: Theme): Element =>
  why === null
    ? div().min_w(0).whitespace_normal().child(text)
    : h_flex()
        .min_w(0)
        .flex_wrap()
        .whitespace_normal()
        .children([...wordEls(text, t.foreground), ...wordEls(why, t.muted)])

/**
 * What is under a choice: how the person's reply to it went, then Change this or the field it opened. The field is
 * measured under a key that reads 0 while none is drawn, so its buttons wait for the box to open, as an empty tab's do.
 */
function choiceEl(c: SinceChoice, p: Paint, isInert: boolean): Element {
  const key = `${c.id} field`
  const height = p.heights.get(key) ?? 0
  const opening = { isOpen: height > 0, startsAt: boxOpensAt(p, key, height, enterDelayMs(height)) }
  const field = c.field
    ? div()
        .w_full()
        .pt(CONTROL_GAP)
        .child(fieldEl(c.field, p, 0, isInert, opening, c.id))
    : div()
  const buttons = c.field === null ? c.buttons : []

  return v_flex()
    .child(choiceTextEl(c, p.t))
    .children(c.feedback ? [feedbackEl(c.id, c.feedback, p)] : [])
    .child(sizeEl(key, p, field).w_full())
    .children(buttons.length > 0 ? [buttonsEl(buttons, p, 0, isInert, 0)] : [])
}

/** One sentence, after its mark. */
const sentenceEl = ({ mark, text }: SinceBlock['sentences'][number], t: Theme): Element =>
  h_flex().items_start().child(markEl(mark, t)).child(div().flex_1().min_w(0).whitespace_normal().child(text))

/**
 * The note's title and text, which start where the page's other headings do, and slide as those do, inside a card that
 * keeps its place. The whole title line opens and shuts it.
 */
export function sinceEl(b: SinceBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('since', b.id, null, p)
  const { toggle } = b
  const inset = lineInsetOf(!b.isAtText)
  const canPress = toggle !== null && !isInert
  const titleText = div().min_w(0).whitespace_normal().child(b.title)
  const titleLine = h_flex()
    .items_start()
    .child(partEl('name', toggle === null ? titleText.text_color(t.muted) : titleText.font_semibold()))
    .children(toggle === null ? [] : [foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert })])
  const title = div()
    .id(`since ${b.id}`)
    .px(p.edge)
    .py(LIST_GAP)
    .rounded(FILL_RADIUS)
    .accessibility_label(b.title)
    .when(canPress, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => {
          if (toggle !== null && p.takesClick(e, foldOf(toggle.does))) p.press(toggle, cx, e.modifiers.alt)
        }),
    )
    .child(slidEl(titleLine, `indent ${b.id} title`, inset, p))
  const sentences = v_flex()
    .gap(SMALL_GAP)
    .children(b.sentences.map(x => sentenceEl(x, t)))
    .children(b.later === null ? [] : [div().text_color(t.muted).child(b.later)])
  const decided = v_flex()
    .gap(SMALL_GAP)
    .children(b.decidedTitle === null ? [] : [div().text_color(t.muted).child(b.decidedTitle)])
    .child(
      v_flex()
        .gap(ITEM_GAP)
        .children(b.decided.map(c => choiceEl(c, p, isInert))),
    )
  const texts = [...(b.sentences.length > 0 ? [sentences] : []), ...(b.decided.length > 0 ? [decided] : [])]

  return v_flex()
    .id(`since-note ${b.id}`)
    .when(!isInert, e => e.on_hover((isOver, cx) => p.overNote(isOver, cx)))
    .child(title)
    .child(
      partEl(
        'under',
        div().when(texts.length > 0, e =>
          e
            .px(p.edge)
            .pb(LIST_GAP)
            .child(slidEl(v_flex().gap(CONTROL_GAP).children(texts), `indent ${b.id} text`, inset, p)),
        ),
      ),
    )
}
