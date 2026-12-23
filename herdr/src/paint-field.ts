import { div } from 'gpui-kit'
import type { Context, Element } from 'gpui-kit'
import { Textarea, TextareaState, v_flex } from 'gpui-base'
import { ENTER_FADE_MS, FAINT_OPACITY, enterDelayMs } from '../../core/view/row-motion'
import { REPLY_FIELD_LINES, TEXT_FIELD_MAX_WIDTH_PT } from '../../core/view/layout'
import type { Field } from './blocks'
import { buttonEvents } from './controller'
import { isEnterEdit } from './enter-edit'
import type { FieldOpening } from './field-wait'
import { BOX_RADIUS, BUTTON_H, INSET, LINE_HEIGHT, SMALL_GAP } from './paint-theme'
import type { Paint, Theme } from './paint-theme'
import { fadedLabel, boxOpensAt, buttonsEl, fadeEl } from './paint-parts'
import { fieldGuardEl } from './paint-guard'
import type { ScopedList } from './scoped-list'
import type { SessionPage } from './session-page'

/** What a text field held, drawn on a page that leaves: the text typed, or the placeholder of an empty one. */
export type StillText = { text: string; isHint: boolean }

/** The open text field: its row, and the page or list the row is on, since sessions share row ids. */
export type OpenField = {
  rowId: string
  owner: SessionPage | ScopedList
  state: TextareaState
  /** Whether the person's keys go to it, rather than to a terminal. */
  hasKeys: boolean
  /** Whether a finished draw showed it. Until then it takes letters but sends nothing. */
  isShown: boolean
  /** The terminal Herdr had focused when the field last took the keys. */
  terminal: string | null
  /** What the field holds, also once its state is released. */
  still: () => StillText
}

type FieldOf = {
  rowId: string
  page: SessionPage
  list: ScopedList | null
  hint: string | undefined
  onEdit: () => void
}

/** Opens the field of a row with its draft. Its edits and its send go to the page or list the row is on. */
export function openField(
  { rowId, page, list, hint, onEdit }: FieldOf,
  hasKeys: boolean,
  focusedTerminal: () => string | null,
): OpenField {
  const placeholder = (list ? list.typingHint : hint) ?? ''
  const state = TextareaState.new({
    placeholder,
    value: list ? (list.drafts.get(rowId) ?? '') : (page.ui.drafts[rowId]?.text ?? ''),
  })
  state.set_auto_grow(1, REPLY_FIELD_LINES)
  const terminal = focusedTerminal()
  const edited = (value: string, cx: Context) => {
    if (list) list.editDraft(rowId, value, cx)
    else page.apply([{ type: 'edit-draft', id: rowId, text: value }], cx)
  }
  let text = state.value()
  const still = () => (text === '' ? { text: placeholder, isHint: true } : { text, isHint: false })
  const field: OpenField = { rowId, owner: list ?? page, state, hasKeys, isShown: false, terminal, still }
  let before = text
  state.on('change', (_e, cx) => {
    before = text
    text = state.value()
    onEdit()
    edited(text, cx)
  })
  state.on('submit', (e, cx) => {
    if (e.shift) return
    if (isEnterEdit(before, text)) {
      text = before
      state.set_value(before)
      edited(text, cx)
    }
    if (!field.isShown) return
    if (list) list.sendDraft(rowId, cx)
    else page.apply(buttonEvents({ is: 'send', rowId }, page.ui, 'key'), cx)
  })
  state.on('focus', () => {
    field.hasKeys = true
    field.terminal = focusedTerminal()
  })
  state.on('blur', () => void (field.hasKeys = false))

  return field
}

/** The space gpui's text field keeps free at the end of its lines, as measured in the Herdr app. */
const LINE_END = 10

/** Text as the field that held it drew it: wrapped alike, and showing its last lines once it is too long. */
const stillEl = ({ text, isHint }: StillText, t: Theme): Element =>
  v_flex()
    .w_full()
    .max_h(REPLY_FIELD_LINES * LINE_HEIGHT)
    .pr(LINE_END)
    .justify_end()
    .overflow_hidden()
    .when(isHint, e => e.text_color(t.muted))
    .child(div().flex_none().w_full().child(text))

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
  const typed = p.input(f.rowId)
  const glide = { duration: ENTER_FADE_MS, startsAt: opening?.startsAt, isStopped: opening?.isStopped ?? false }
  const fieldKey = `text field ${place}`
  const faded = (e: Element) =>
    opening === null ? e : fadeEl(e.id(fieldKey), fieldKey, opening.isOpen ? 1 : FAINT_OPACITY, glide, p)
  const box = typed
    ? faded(div())
        .min_h(BUTTON_H)
        .px(INSET)
        .py(SMALL_GAP)
        .rounded(BOX_RADIUS)
        .border_1()
        .border_color(t.input)
        .child('isHint' in typed ? stillEl(typed, t) : Textarea.new(typed).w_full())
    : null
  const input = box ? [fieldGuardEl(box, p, isInert)] : []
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
