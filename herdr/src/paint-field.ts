import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { Textarea, v_flex } from 'gpui-base'
import { ENTER_FADE_MS, FAINT_OPACITY, enterDelayMs } from '../../core/view/row-motion'
import { TEXT_FIELD_MAX_WIDTH_PT } from '../../core/view/layout'
import type { Field } from './blocks'
import type { FieldOpening } from './field-wait'
import { BOX_RADIUS, BUTTON_H, INSET, SMALL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { fadedLabel, boxOpensAt, buttonsEl, fadeEl } from './paint-parts'

export function controlsOpening(
  key: string,
  opening: FieldOpening | null,
  p: Paint,
  isInert = false,
  hasStatus = true,
): FieldOpening | null {
  if (isInert) return { isOpen: true, startsAt: p.now, ...opening, isStopped: true }
  if (!hasStatus) return opening
  const height = p.heights.get(key)
  if (p.isAtOnce(key) || height === undefined || opening?.isStopped) return opening
  const startsAt = boxOpensAt(p, `fit ${key}`, height, enterDelayMs(height))
  if (!opening && p.now >= startsAt + ENTER_FADE_MS) return null
  return { isOpen: opening?.isOpen ?? true, startsAt: Math.max(opening?.startsAt ?? 0, startsAt) }
}

/**
 * A field over its buttons, which sit at the right edge of the row under it, both as wide as the line up to
 * `TEXT_FIELD_MAX_WIDTH_PT`. A field a press brings in shows its text field at `FAINT_OPACITY` at once, so the press
 * shows, and the growing box cuts it only while it is that faint. Its text field fades to full and its buttons, at the
 * bottom of that box, fade in once the box is nearly open, at `opening`'s start, as an entering block's content
 * does. A leaving field keeps its buttons' fade toward shown, so buttons closed mid-fade go on from where they are while
 * the field fades out, instead of drawing at full opacity. A row's field that the row stops drawing, as when the row
 * closes, holds its fades where they show, so the row's fading panel fades it out from there instead of on toward full.
 * `place` names its fades: its row's id, unless another place draws a field for that row too.
 */
export function fieldEl(
  f: Field,
  p: Paint,
  indent: number,
  isInert = false,
  opening: FieldOpening | null = null,
  place = f.rowId,
): Element {
  const { t } = p
  const state = p.input(f.rowId)
  const glide = { duration: ENTER_FADE_MS, startsAt: opening?.startsAt, isStopped: opening?.isStopped ?? false }
  const fieldKey = `text field ${place}`
  const faded = (e: Element) =>
    opening === null ? e : fadeEl(e.id(fieldKey), fieldKey, opening.isOpen ? 1 : FAINT_OPACITY, glide, p)
  const input = state
    ? [
        faded(div())
          .min_h(BUTTON_H)
          .px(INSET)
          .py(SMALL_GAP)
          .rounded(BOX_RADIUS)
          .border_1()
          .border_color(t.input)
          .child(Textarea.new(state).w_full()),
      ]
    : []
  const key = `buttons ${place}`
  const label = p.motion.get(place)?.label
  const exit = f.buttons.find(b => b.does.is === 'leave')
  const isLeaving = label != null && exit != null && label.line !== exit.label
  const buttons = isLeaving ? f.buttons.map(b => (b === exit ? { ...b, label: label.line } : b)) : f.buttons
  const actions = buttonsEl(
    buttons,
    p,
    0,
    b => isInert || (isLeaving && b.does.is === 'leave'),
    false,
    undefined,
    (b, el) => (label && b.does.is === 'leave' ? fadedLabel(div().child(el), `exit label ${place}`, label, p) : el),
  )

  return v_flex()
    .pl(indent)
    .child(
      v_flex()
        .w_full()
        .max_w(TEXT_FIELD_MAX_WIDTH_PT)
        .children(input)
        .child(
          actions.justify_end().when(opening !== null, e => fadeEl(e.id(key), key, opening?.isOpen ? 1 : 0, glide, p)),
        ),
    )
}
