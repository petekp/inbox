import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { h_flex, v_flex } from 'gpui-base'
import type { Block } from './blocks'
import { CONTROL_GAP, EDGE, HEAD_LINE, HEAD_TEXT, TEXT_X, colorOf, faintOf } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { goalBarEl } from './paint-goal-bar'
import { nestedEl } from './paint-parts'

/** A rule's line, filling the space beside its text. */
export const ruleLine = (t: Theme): Element => div().flex_1().border_t(1).border_color(t.border)

/**
 * A rule, with its text, such as Later or the head's title, at the mark column, where the Goal heading starts, or at the
 * text column, where a met goal's heading does. It slides from one to the other and keeps its right end.
 */
export function ruleEl(b: Extract<Block, { kind: 'rule' }>, p: Paint): Element {
  const { t } = p
  const line = nestedEl(h_flex(), `indent ${b.id}`, 0, p, lineInsetOf(b.isAtText !== true)).pl(p.edge)
  if (b.text === null) return line.child(ruleLine(t))

  return line
    .gap(CONTROL_GAP)
    .items_center()
    .child(
      div()
        .flex_none()
        .text_color(b.isTitle ? t.foreground : t.muted)
        .when(b.isTitle, e => e.font_semibold())
        .child(b.text),
    )
    .child(ruleLine(t))
}

/** How far a note, a rule or a field starts in from the edge: none at the edge, else to the text column. */
export const lineInsetOf = (isAtEdge: boolean): number => (isAtEdge ? 0 : TEXT_X - EDGE)

export function noteEl(
  b: Extract<Block, { kind: 'note' }>,
  p: Paint,
  buttons: Element[] = [],
  feedback: Element[] = [],
): Element {
  const { t } = p
  const line = nestedEl(h_flex(), `indent ${b.id}`, b.depth, p, lineInsetOf(b.isAtEdge)).pl(p.edge)
  if (b.bar) return line.child(goalBarEl(b.bar, b.isAtEdge, p))
  const text = div()
    .min_w(0)
    .when(b.isStrong, e => e.font_semibold())
    .text_color(b.isStrong ? t.foreground : b.level === 'faint' ? faintOf(t) : colorOf(t, b.tone))
    .child(b.text)

  if (b.areButtonsUnder)
    return line.child(
      v_flex()
        .flex_1()
        .min_w(0)
        .child(text.whitespace_normal())
        .when(buttons.length > 0, e => e.child(h_flex().pt(CONTROL_GAP).gap(CONTROL_GAP).children(buttons)))
        .children(feedback),
    )

  return line
    .flex_wrap()
    .gap_x(CONTROL_GAP)
    .items_baseline()
    .whitespace_normal()
    .when(b.isStrong, e => e.text_size(HEAD_TEXT).line_height(HEAD_LINE))
    .child(text)
    .when(buttons.length > 0, e => e.child(h_flex().flex_none().items_center().gap(CONTROL_GAP).children(buttons)))
}
