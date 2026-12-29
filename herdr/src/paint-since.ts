import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { foldOf } from './fold-all'
import type { SinceBlock, SinceChoice } from './since-block'
import { enterDelayMs } from '../../core/view/row-motion'
import { nameWords } from '../../core/domain/status-limits'
import { CHANGE_WORD_GAP } from '../../core/view/steps-note'
import { lastWordEl, partsOf, statusPartEl } from './paint-status-line'
import { fieldEl } from './paint-field'
import { boxOpensAt, buttonsEl, markEl } from './paint-parts'
import { sizeEl } from './paint-space'
import { NO_BREAK_SPACE } from './styled-words'
import { foldChevronEl } from './paint-chevron'
import { feedbackEl, wordEls } from './paint-text'
import { CHILD_GAP, CONTROL_GAP, FILL_RADIUS, LIST_GAP, SMALL_GAP, pressedFillOf } from './paint-theme'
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
    .children(buttons.length > 0 ? [buttonsEl(buttons, p, 0, isInert)] : [])
}

/** One change: its mark, its name, and then its muted word, which wraps with the name's last word. */
function changeEl({ mark, name, word }: SinceBlock['changes'][number], t: Theme): Element {
  const words = nameWords(name).map(w => w.replaceAll(' ', NO_BREAK_SPACE))
  const last = statusPartEl(`${words.at(-1) ?? ''}${word === null ? '' : CHANGE_WORD_GAP}`)

  return h_flex()
    .items_start()
    .child(markEl(mark, t))
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .flex_wrap()
        .children(words.slice(0, -1).map(w => statusPartEl(`${w}${NO_BREAK_SPACE}`)))
        .child(lastWordEl(last, word === null ? [] : [statusPartEl(word).text_color(t.muted)])),
    )
}

/** The note's text, which starts where the page's other text does. The whole title line opens and shuts it. */
export function sinceEl(b: SinceBlock, p: Paint, isInert: boolean): Element {
  const { t } = p
  const { partEl } = partsOf('since', b.id, null, p)
  const title = h_flex()
    .id(`since ${b.id}`)
    .items_start()
    .px(p.edge)
    .py(LIST_GAP)
    .rounded(FILL_RADIUS)
    .accessibility_label(b.title)
    .when(!isInert, e =>
      e
        .active(s => s.bg(pressedFillOf(t)))
        .on_click((e, cx) => {
          if (p.takesClick(e, foldOf(b.toggle.does))) p.press(b.toggle, cx, e.modifiers.alt)
        }),
    )
    .child(partEl('name', div().min_w(0).whitespace_normal().font_semibold().child(b.title)))
    .child(foldChevronEl(t, { isOpen: b.isOpen, isLive: !isInert }))
  const changes = v_flex()
    .gap(SMALL_GAP)
    .children(b.changes.map(c => changeEl(c, t)))
  const decided = v_flex()
    .gap(SMALL_GAP)
    .children(b.decidedTitle === null ? [] : [div().text_color(t.muted).child(b.decidedTitle)])
    .child(
      v_flex()
        .gap(CHILD_GAP)
        .children(b.decided.map(c => choiceEl(c, p, isInert))),
    )
  const texts = [...(b.changes.length > 0 ? [changes] : []), ...(b.decided.length > 0 ? [decided] : [])]

  return v_flex()
    .child(title)
    .child(
      partEl(
        'under',
        v_flex().when(texts.length > 0, e => e.px(p.edge).pb(LIST_GAP).gap(CONTROL_GAP).children(texts)),
      ),
    )
}
