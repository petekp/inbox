import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import { enterDelayMs } from '../../core/view/row-motion'
import type { Button } from './blocks'
import type { ChoiceLine, ChoiceReason } from './choice-block'
import { foldOf } from './fold-all'
import { fieldEl } from './paint-field'
import { FILL_PAD } from './paint-frame'
import { padOf } from './paint-gaps'
import { lineInsetOf } from './paint-notes'
import { boxOpensAt, buttonsEl, nestedEl } from './paint-parts'
import { sizeEl, titleEl } from './paint-space'
import { feedbackEl } from './paint-text'
import { CONTROL_GAP, FILL_RADIUS, hoverFillOf, pressedFillOf } from './paint-theme'
import type { Paint } from './paint-theme'
import { titleTextEl } from './paint-title-text'

/** A choice's line. The whole of it takes the press. */
export function choiceEl(b: ChoiceLine, p: Paint, isInert: boolean): Element {
  const press: Button = {
    id: b.id,
    label: b.title,
    emphasis: 'quiet',
    isOut: false,
    hotkey: null,
    does: { is: 'view', change: b.change },
  }
  const line = div()
    .id(`choice press ${b.id}`)
    .flex_1()
    .min_w(0)
    .px(FILL_PAD)
    .mx(-FILL_PAD)
    .py(padOf(b))
    .rounded(FILL_RADIUS)
    .accessibility_label(b.title)
    .when(!isInert, e =>
      e
        .hover(s => s.bg(hoverFillOf(p.t)))
        .active(s => s.bg(pressedFillOf(p.t)))
        .on_click((e, cx) => {
          if (p.takesClick(e, foldOf(press.does))) p.press(press, cx, e.modifiers.alt)
        }),
    )
    .child(titleEl(b, p, h_flex().child(titleTextEl(b, p, p.t.foreground))))

  return nestedEl(h_flex(), `indent ${b.id}`, 0, p, lineInsetOf(b.isAtEdge))
    .pl(p.edge)
    .when(!isInert, e => e.on_hover((isOver, cx) => p.overNote(b.id, isOver, cx)))
    .child(line)
}

/**
 * What is under an open choice. The field is measured under a key that reads 0 while none is drawn, so its buttons wait
 * for the box to open, as an empty tab's do.
 */
export function choiceReasonEl(b: ChoiceReason, p: Paint, isInert: boolean): Element {
  const key = `${b.id} field`
  const height = p.heights.get(key) ?? 0
  const opening = { isOpen: height > 0, startsAt: boxOpensAt(p, key, height, enterDelayMs(height)) }
  const field = b.field
    ? div()
        .w_full()
        .pt(CONTROL_GAP)
        .child(fieldEl(b.field, p, 0, isInert, opening, b.id))
    : div()
  const buttons = b.field === null ? b.buttons : []
  const text = v_flex()
    .flex_1()
    .min_w(0)
    .children(b.why === null ? [] : [div().whitespace_normal().text_color(p.t.muted).child(b.why)])
    .children(b.feedback ? [feedbackEl(b.id, b.feedback, p)] : [])
    .child(sizeEl(key, p, field).w_full())
    .children(buttons.length > 0 ? [buttonsEl(buttons, p, 0, isInert, CONTROL_GAP)] : [])

  return nestedEl(h_flex(), `indent ${b.id}`, 0, p, lineInsetOf(b.isAtEdge))
    .pl(p.edge)
    .items_start()
    .when(!isInert, e => e.on_hover((isOver, cx) => p.overNote(b.id, isOver, cx)))
    .child(text)
}
