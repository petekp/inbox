import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { Textarea, TextareaState, v_flex } from 'gpui-base'
import { ENTER_FADE_MS, FAINT_OPACITY, enterDelayMs } from '../../core/view/row-motion'
import { REPLY_FIELD_LINES, TEXT_FIELD_MAX_WIDTH_PT } from '../../core/view/layout'
import type { Field } from './blocks'
import { buttonEvents } from './controller'
import { isEnterEdit } from './enter-edit'
import type { FieldOpening } from './field-wait'
import type { PaneContext } from './paint-context'
import type { TypedKey } from './paint-screen'
import { BOX_RADIUS, BUTTON_H, INSET, SMALL_GAP } from './paint-theme'
import type { Paint } from './paint-theme'
import { fadedLabel, boxOpensAt, buttonsEl, fadeEl } from './paint-parts'
import { fieldGuardEl } from './paint-guard'
import type { PaneSteps } from './paint-steps'
import { pointWords, typedEvents } from './points-field'
import { isPointFieldId } from './points-place'
import type { ScopedList } from './scoped-list'
import type { SessionPage } from './session-page'

/** The open text field: its row, and the page or list the row is on, since sessions share row ids. */
export type OpenField = {
  rowId: string
  owner: SessionPage | ScopedList
  state: TextareaState
  /** Whether the person's keys go to it, rather than to a terminal. */
  hasKeys: boolean
  /** Whether a finished draw showed it. Until then it takes letters but sends nothing, as while its row is behind. */
  isShown: boolean
  /** The terminal Herdr had focused when the field last took the keys. */
  terminal: string | null
  /** Ends what its letters do, and gives its text field, which the rows on screen may still show. */
  close: () => TextareaState
}

/** The row a reply is typed on, on the page or list it is on. */
type Drafted = { rowId: string; page: SessionPage; list: ScopedList | null }

function draftOf({ rowId, page, list }: Drafted): string {
  if (list) return list.drafts.get(rowId) ?? ''
  return isPointFieldId(rowId) ? pointWords(page, rowId) : (page.ui.drafts[rowId]?.text ?? '')
}

const editDraft = ({ rowId, page, list }: Drafted, text: string, cx: PaneContext): void => {
  if (list) list.editDraft(rowId, text, cx)
  else page.apply(typedEvents(page.ui, rowId, text), cx)
}

/** Puts a key typed before the row's field is made into its draft, which the field opens with. Gives whether it did. */
export function typeAhead(of: Drafted, { keystroke, key_char }: TypedKey, cx: PaneContext): boolean {
  const draft = draftOf(of)
  const isBackspace = keystroke === 'backspace'
  const isLetter = key_char !== undefined && key_char >= ' '
  if (isBackspace) editDraft(of, [...draft].slice(0, -1).join(''), cx)
  else if (isLetter) editDraft(of, draft + key_char, cx)
  return isBackspace || isLetter
}

type FieldOf = Drafted & {
  hint: string | undefined
  onEdit: () => void
  /** Runs after each Return that submits the field. */
  onSubmit: () => void
  steps: PaneSteps
}

/** Opens the field of a row with its draft. Its edits and its send go to the page or list the row is on. */
export function openField(
  { hint, onEdit, onSubmit, steps, ...of }: FieldOf,
  hasKeys: boolean,
  focusedTerminal: () => string | null,
): OpenField {
  const { rowId, page, list } = of
  const draft = draftOf(of)
  const state = TextareaState.new({ placeholder: (list ? list.typingHint : hint) ?? '', value: draft })
  state.set_selected_range({ start: draft.length, end: draft.length })
  state.set_auto_grow(1, REPLY_FIELD_LINES)
  const terminal = focusedTerminal()
  let isClosed = false
  const close = () => {
    isClosed = true
    return state
  }
  const field: OpenField = { rowId, owner: list ?? page, state, hasKeys, isShown: false, terminal, close }
  const edited = (value: string, cx: PaneContext) => editDraft(of, value, cx)
  let text = state.value()
  let before = text
  state.on('change', (_e, cx) => {
    if (isClosed) return
    before = text
    text = state.value()
    onEdit()
    edited(text, steps.inputContextOf(cx))
  })
  state.on('submit', (e, eventCx) => {
    if (e.shift || isClosed) return
    const cx = steps.inputContextOf(eventCx)
    if (isEnterEdit(before, text)) {
      text = before
      state.set_value(before)
      edited(text, cx)
    }
    if (!field.isShown || steps.isBehind(rowId)) return
    if (list) list.sendDraft(rowId, cx)
    else if (isPointFieldId(rowId)) page.apply([{ type: 'point-field', name: null }], cx)
    else page.apply(buttonEvents({ is: 'send', rowId }, page.ui, 'key'), cx)
    onSubmit()
  })
  state.on('focus', () => {
    field.hasKeys = true
    field.terminal = focusedTerminal()
  })
  state.on('blur', () => void (field.hasKeys = false))

  return field
}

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
 * `place` names its fades: its row's id, unless another place draws a field for that row too. `radius` is the corner of
 * the field's box.
 */
export function fieldEl(
  f: Field,
  p: Paint,
  indent: number,
  isInert = false,
  opening: FieldOpening | null = null,
  place = f.rowId,
  radius = BOX_RADIUS,
): Element {
  const { t } = p
  const state = p.input(f.rowId)
  const glide = { duration: ENTER_FADE_MS, startsAt: opening?.startsAt, isStopped: opening?.isStopped ?? false }
  const fieldKey = `text field ${place}`
  const faded = (e: Element) =>
    opening === null ? e : fadeEl(e.id(fieldKey), fieldKey, opening.isOpen ? 1 : FAINT_OPACITY, glide, p)
  const box = state
    ? faded(div())
        .min_h(BUTTON_H)
        .px(INSET)
        .py(SMALL_GAP)
        .rounded(radius)
        .border_1()
        .border_color(t.input)
        .child(Textarea.new(state).w_full())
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
        .when(f.buttons.length > 0, e =>
          e.child(
            actions
              .justify_end()
              .when(opening !== null, e => fadeEl(e.id(key), key, opening?.isOpen ? 1 : 0, glide, p)),
          ),
        ),
    )
}
