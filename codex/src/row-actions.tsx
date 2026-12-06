import type { ActionEmphasis, ActionIcon, RowView } from '../../core/view/rows'
import { actionId } from '../../core/domain/press-labels'
import type { RowPress } from '../../core/domain/presses'
import type { PressKind } from '../../types'
import type { InputKind } from '../../core/view/ui-controller-types'
import { actionLabel, ROW_COPY } from '../../core/view/rows'
import { rowKeyPlan } from '../../core/view/action-plan'
import type { AnswerRow } from '../../core/view/action-plan'
import { REPLY_FIELD_LINES } from '../../core/view/layout'

/** The input a click event came from: a key pressed on a focused button sends a click with no clicks counted. */
export const inputOf = (e: MouseEvent): InputKind => (e.detail === 0 ? 'key' : 'click')

const ICONS = {
  check: 'M20 6 9 17l-5-5',
  play: 'M7 4.5v15l12-7.5z',
  copy: 'M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  open: 'M7 17 17 7M8 7h9v9',
  retry: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  undo: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  right: 'm9 18 6-6-6-6',
  down: 'm6 9 6 6 6-6',
} as const
export type IconName = keyof typeof ICONS
const ACTION_ICONS: Record<ActionIcon, IconName> = {
  done: 'check',
  retry: 'retry',
  open: 'open',
  copy: 'copy',
  run: 'play',
}

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={ICONS[name]} />
    </svg>
  )
}

type RowAction = {
  label: string
  /** An answer's line under its button. */
  note?: string
  emphasis: ActionEmphasis
  isDismiss?: boolean
  icon?: IconName
  /** Its press is out, so it draws dim and ignores presses. */
  isOut?: boolean
  run: (by: InputKind) => void
}

type LedgerAction = RowAction & { hotkey?: string }

/** `pressing` is the action of a press on its way to the server, which the row's view does not show yet. */
export function ledgerActions(
  row: RowView,
  allOptions: boolean,
  pressing: string | null,
  on: {
    press: (press: RowPress, kind: PressKind, by: InputKind) => void
    reply: () => void
    discard: () => void
    showOptions: () => void
  },
): { options: LedgerAction[]; keys: LedgerAction[]; more: LedgerAction[]; answerRow: AnswerRow | null } {
  const planned = rowKeyPlan(row, allOptions)
  type Drawn =
    | (typeof planned.keys)[number]
    | { slot: 'choice'; action: (typeof planned.options)[number]['action']; hotkey?: string }
  const draw = (k: Drawn): LedgerAction => {
    if (k.slot === 'retry')
      return { label: k.label, emphasis: k.emphasis, icon: k.icon, run: by => on.press(k.press, k.kind, by) }
    if (k.slot === 'allOptions') return { label: k.label, emphasis: k.emphasis, run: on.showOptions }
    const a = k.action
    return {
      label: actionLabel(a),
      emphasis: a.emphasis,
      ...(k.hotkey ? { hotkey: k.hotkey } : {}),
      ...(a.icon ? { icon: ACTION_ICONS[a.icon] } : {}),
      ...(a.press.action === 'dismiss' ? { isDismiss: true } : {}),
      ...(a.isOut || actionId(a.press) === pressing ? { isOut: true } : {}),
      run:
        a.press.action === 'type'
          ? on.reply
          : a.press.action === 'discard'
            ? on.discard
            : by => on.press(a.press, a.kind, by),
    }
  }
  return {
    options: planned.options.map(o => ({
      ...draw({ slot: 'choice', action: o.action, ...(o.hotkey ? { hotkey: o.hotkey } : {}) }),
      ...(o.note ? { note: o.note } : {}),
    })),
    keys: planned.keys.map(draw),
    more: planned.more.map(draw),
    answerRow: planned.answerRow,
  }
}

/**
 * The height `field` takes to show its text whole, up to `REPLY_FIELD_LINES` lines, past which its text scrolls. It
 * reads the text's height at no height, then puts the field's height back.
 */
function fieldHeight(field: HTMLTextAreaElement): number {
  const css = getComputedStyle(field)
  const line = parseFloat(css.lineHeight)
  const padY = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom)
  const borderY = parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth)
  const shown = field.style.height
  field.style.height = '0px'
  const lines = Math.round((field.scrollHeight - padY) / line)
  field.style.height = shown
  return Math.min(REPLY_FIELD_LINES, Math.max(1, lines)) * line + padY + borderY
}

/**
 * A text field that starts one line tall and grows with its text, a line at a time. Enter sends its form and Shift+Enter
 * adds a line. Each draw sets its height, so the row's glide carries a change of height. `onDraft` hears whether the
 * text changed the field's height, which needs a draw.
 */
export function TextField({
  id,
  value,
  hint,
  onDraft,
}: {
  id: string
  value: string
  hint: string
  onDraft: (text: string, isResized: boolean) => void
}) {
  return (
    <textarea
      class="field"
      id={`type-${id}`}
      rows={1}
      value={value}
      placeholder={hint}
      aria-label={hint}
      ref={field => {
        if (field) field.style.height = `${fieldHeight(field)}px`
      }}
      onKeyDown={e => {
        const isSend = e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing
        if (!isSend) return
        e.preventDefault()
        e.currentTarget.form?.requestSubmit()
      }}
      onInput={e => {
        const field = e.currentTarget
        onDraft(field.value, fieldHeight(field) !== field.getBoundingClientRect().height)
      }}
    />
  )
}

type Reply = {
  id: string
  hint: string
  draft: () => string
  onDraft: (text: string, isResized: boolean) => void
  send: (text: string) => void
  exit: 'cancel' | 'discard'
  onExit: () => void
}

export function ActionButton({ action, isBlocked }: { action: RowAction; isBlocked: () => boolean }) {
  return (
    <button
      type="button"
      class={`${action.emphasis === 'primary' ? 'key primary' : action.emphasis === 'quiet' ? 'key ghost' : 'key'}${action.isDismiss ? ' dismiss' : ''}${action.isOut ? ' out' : ''}`}
      disabled={isBlocked() || action.isOut === true}
      onClick={e => {
        if (!isBlocked() && !action.isOut) action.run(inputOf(e))
      }}
    >
      {action.icon ? <Icon name={action.icon} /> : null}
      {action.label}
    </button>
  )
}

export function RowActions({
  keys,
  more,
  reply,
  isBlocked,
  followsAnswers = false,
  part = {},
}: {
  keys: RowAction[]
  more: RowAction[]
  reply: Reply | null
  followsAnswers?: boolean
  isBlocked: () => boolean
  /** The attributes that place the actions as a part of an open row, `partGap` under the part above. */
  part?: Record<string, unknown>
}) {
  if (reply)
    return (
      <div class="actions" {...part}>
        <form
          onSubmit={e => {
            e.preventDefault()
            const text = reply.draft().trim()
            if (text) reply.send(text)
          }}
        >
          <TextField id={reply.id} value={reply.draft()} hint={reply.hint} onDraft={reply.onDraft} />
          <button type="submit" class="key primary">
            {ROW_COPY.send}
          </button>
          <button type="button" class="key ghost" onClick={reply.onExit}>
            {ROW_COPY[reply.exit]}
          </button>
        </form>
      </div>
    )
  return (
    <div class="actions" {...part}>
      {keys.length + more.length > 0 ? (
        <div class={followsAnswers ? 'keys follows-answers' : 'keys'}>
          {keys.map(action => (
            <ActionButton action={action} isBlocked={isBlocked} />
          ))}
          {more.length > 0 ? (
            <div class="follow-ups">
              {more.map(action => (
                <ActionButton action={action} isBlocked={isBlocked} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
