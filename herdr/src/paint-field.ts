import { div } from 'gpui-kit'
import type { Element } from 'gpui-kit'
import { Textarea, TextareaState, v_flex } from 'gpui-base'
import { withoutLast } from '../../core/domain/text'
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
import { isSendLockedOn } from './row-lock'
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
  /** Ends what its letters do. */
  close: () => void
}

/** The row a reply is typed on, on the page or list it is on. */
type Drafted = { rowId: string; page: SessionPage; list: ScopedList | null }

const draftOf = ({ rowId, page, list }: Drafted): string =>
  list ? (list.drafts.get(rowId) ?? '') : (page.ui.drafts[rowId]?.text ?? '')

const editDraft = ({ rowId, page, list }: Drafted, text: string, cx: PaneContext): void => {
  if (list) list.editDraft(rowId, text, cx)
  else page.apply([{ type: 'edit-draft', id: rowId, text }], cx)
}

/** Puts a key typed before the row's field is made into its draft, which the field opens with. Gives whether it did. */
export function typeAhead(of: Drafted, { keystroke, key_char }: TypedKey, cx: PaneContext): boolean {
  const draft = draftOf(of)
  const isBackspace = keystroke === 'backspace'
  const isLetter = key_char !== undefined && key_char >= ' '
  if (isBackspace) editDraft(of, withoutLast(draft), cx)
  else if (isLetter) editDraft(of, draft + key_char, cx)
  return isBackspace || isLetter
}

type FieldOf = Drafted & {
  hint: string | undefined
  onEdit: () => void
  steps: PaneSteps
}

/** Opens the field of a row with its draft. Its edits and its send go to the page or list the row is on. */
export function openField(
  { hint, onEdit, steps, ...of }: FieldOf,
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
  const close = () => void (isClosed = true)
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
    const isLocked = isSendLockedOn(steps.onScreen?.memory.lock ?? null, rowId, Date.now())
    if (!field.isShown || steps.isBehind(rowId) || isLocked) return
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

type DrawnField = Pick<OpenField, 'rowId' | 'owner' | 'state'>

/** The look's open field, and the one it closed last, which that field's row still draws while the row closes. */
export type DrawnFields = { input: DrawnField | null; leftField: DrawnField | null }

/** Closes the open field. Its text field stays until the next one closes, so its closing row can fade it out. */
export function leaveField(
  host: DrawnFields & { input: OpenField | null; readonly steps: Pick<PaneSteps, 'releaseOnceDrawn'> },
): void {
  if (host.input === null) return
  if (host.leftField) host.steps.releaseOnceDrawn(host.leftField.state)
  host.input.close()
  host.leftField = host.input
  host.input = null
}

/**
 * The text field row `rowId` draws: the open one, or in a part that takes no presses the one closed last, when one of
 * `shown`, the page and list on screen, had it.
 */
export function fieldStateOf(
  { input, leftField }: DrawnFields,
  shown: readonly (OpenField['owner'] | undefined)[],
  rowId: string,
  isInert: boolean,
): TextareaState | null {
  if (input?.rowId === rowId) return input.state
  const isLeft = isInert && leftField?.rowId === rowId && shown.includes(leftField.owner)

  return isLeft ? leftField.state : null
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
  const state = p.input(f.rowId, isInert)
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
        .child(
          actions.justify_end().when(opening !== null, e => fadeEl(e.id(key), key, opening?.isOpen ? 1 : 0, glide, p)),
        ),
    )
}
