import type { UiPressArgument } from 'claude-code'
import type { PaneBase, PaneHandlers } from './pane-context'
import type { KeyAction } from './pane-keys'
import { fieldKey, openFields } from './pane-keys'
import type { PaneRowKeys } from './pane-row-keys'
import { paneState } from '../mod/mod-state'
import { DESKTOP_CELL_PT, desktopFieldRows, terminalFieldColumns, terminalFieldRows } from './pane-sizes'
import { desktopLines } from './desktop-metrics'
import { DESKTOP_NO_SUBMIT, desktopFieldPt, fieldOverButtons } from './pane-field'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { lineCount } from './terminal-text'
import type { Drawn } from './pane-status-tops'
import type { PaneStatusLines } from './pane-status-lines'
import { ROW_COPY } from '../../core/view/rows'

/** An open field's height follows what is typed, so its lines are not counted. */
export const uncounted = (el: JSX.Element): Drawn => ({ el, lines: null })

/** A text field of the Status page: whose words it holds, its placeholder and the label of its submit button. */
type StatusFieldOf = { id: string; placeholder: string; submit: string }

/** The Status page's text field over its Cancel and submit buttons, in the terminal and desktop looks. */
export function paneStatusField(
  {
    e,
    look,
    release,
    Box,
    Input,
    drafts,
    listColumns,
    statusMarkAt,
    desktopBlockWidth,
    fieldKeyRow,
  }: Pick<PaneBase, 'e' | 'look' | 'release' | 'Box' | 'Input' | 'drafts' | 'listColumns'> &
    Pick<PaneStatusLines, 'statusMarkAt' | 'desktopBlockWidth'> &
    Pick<PaneRowKeys, 'fieldKeyRow'>,
  {
    editDraft,
    closeField,
    sendTyped,
    sendDraft,
  }: Pick<PaneHandlers, 'editDraft' | 'closeField' | 'sendTyped' | 'sendDraft'>,
  paragraph: (key: string, text: string) => Drawn,
) {
  /** Closes the field and keeps its draft. */
  const cancel = (id: string): KeyAction => ({
    key: `cancel-${id}`,
    label: ROW_COPY.cancel,
    kind: 'view',
    emphasis: FIELD_EMPHASIS.leave,
    onPress: () => void closeField(id),
  })
  const save = ({ id, submit }: StatusFieldOf): KeyAction => ({
    key: `save-${id}`,
    label: submit,
    kind: 'handoff',
    emphasis: FIELD_EMPHASIS.submit,
    onPress: press => void sendDraft(id, press.surface),
  })
  const submitLabel = (submit: string) => (look === 'desktop' ? submit : submit.toLowerCase())
  /** The desktop field's width, `inset` cells in from the head's column. */
  const fieldPt = (inset: number) => desktopFieldPt(desktopBlockWidth - inset * DESKTOP_CELL_PT)
  const textColumns = (inset: number) => listColumns - statusMarkAt - inset
  const fieldColumns = (inset: number) => terminalFieldColumns(release, textColumns(inset), e.props.bodyColumns - inset)
  /** The field takes the reply field's heights, for a field `inset` cells in from the head's column. */
  const fieldRowCount = (text: string, inset: number, label: string) =>
    look === 'desktop'
      ? desktopFieldRows(text, fieldPt(inset), (line, pt) => desktopLines(line, pt).length)
      : terminalFieldRows(text, label, { textColumns: textColumns(inset), boxColumns: fieldColumns(inset) }, lineCount)
  const input = (
    Field: NonNullable<typeof Input>,
    inset: number,
    { id, placeholder }: StatusFieldOf,
    label: string,
  ) => (
    <Field
      key={fieldKey(id)}
      placeholder={placeholder}
      {...(openFields.get(id)?.seed ? { value: openFields.get(id)?.seed } : {})}
      submitLabel={look === 'desktop' ? DESKTOP_NO_SUBMIT : label}
      autoFocus
      rows={fieldRowCount(drafts[id]?.text ?? openFields.get(id)?.seed ?? '', inset, label)}
      onInput={(value: string) => void editDraft(id, value)}
      onSubmit={(value: string, submit: { surface: UiPressArgument['surface'] }) =>
        sendTyped(id, value, submit.surface)
      }
    />
  )
  /**
   * The text field, as many rows tall as `fieldRowCount` gives, over its buttons, `inset` cells in from the
   * head's column: the mark column under a met goal. When the prompt kept the keys, a
   * line under it says to click it.
   */
  const field = (inset: number, of: StatusFieldOf): Drawn[] =>
    Input === null
      ? []
      : [
          uncounted(
            fieldOverButtons(
              { look, Box },
              `${of.id}-field`,
              input(Input, inset, of, submitLabel(of.submit)),
              fieldKeyRow(`${of.id}-field`, inFieldOrder({ leave: cancel(of.id), submit: save(of) })),
              { desktopPt: fieldPt(inset), textColumns: textColumns(inset), fieldColumns: fieldColumns(inset) },
            ),
          ),
          ...(paneState.fieldWithoutKeys === of.id ? [paragraph(`${of.id}-field-click`, ROW_COPY.clickField)] : []),
        ]

  return field
}
