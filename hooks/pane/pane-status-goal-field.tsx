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
import { GOAL_FIELD, GOAL_KEYS_ID, goalSubmitLabel } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import { ROW_COPY } from '../../core/view/rows'

/** An open field's height follows what is typed, so its lines are not counted. */
export const uncounted = (el: JSX.Element): Drawn => ({ el, lines: null })

/** The goal's text field over its Cancel and Save, in the terminal and desktop looks. */
export function paneGoalField(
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
  const cancel: KeyAction = {
    key: `cancel-${GOAL_KEYS_ID}`,
    label: ROW_COPY.cancel,
    kind: 'view',
    emphasis: FIELD_EMPHASIS.leave,
    onPress: () => void closeField(GOAL_KEYS_ID),
  }
  const save = (label: string): KeyAction => ({
    key: `save-${GOAL_KEYS_ID}`,
    label,
    kind: 'handoff',
    emphasis: FIELD_EMPHASIS.submit,
    onPress: press => void sendDraft(GOAL_KEYS_ID, press.surface),
  })
  const submitLabel = (page: StatusPage) =>
    look === 'desktop' ? goalSubmitLabel(page) : goalSubmitLabel(page).toLowerCase()
  /** The desktop field's width, `inset` cells in from the head's column. */
  const fieldPt = (inset: number) => desktopFieldPt(desktopBlockWidth - inset * DESKTOP_CELL_PT)
  const textColumns = (inset: number) => listColumns - statusMarkAt - inset
  const fieldColumns = (inset: number) => terminalFieldColumns(release, textColumns(inset), e.props.bodyColumns - inset)
  /** The field takes the reply field's heights, for a field `inset` cells in from the head's column. */
  const fieldRowCount = (text: string, inset: number, label: string) =>
    look === 'desktop'
      ? desktopFieldRows(text, fieldPt(inset), (line, pt) => desktopLines(line, pt).length)
      : terminalFieldRows(text, label, { textColumns: textColumns(inset), boxColumns: fieldColumns(inset) }, lineCount)
  const goalInput = (Field: NonNullable<typeof Input>, inset: number, label: string) => (
    <Field
      key={fieldKey(GOAL_KEYS_ID)}
      placeholder={GOAL_FIELD.placeholder}
      {...(openFields.get(GOAL_KEYS_ID)?.seed ? { value: openFields.get(GOAL_KEYS_ID)?.seed } : {})}
      submitLabel={look === 'desktop' ? DESKTOP_NO_SUBMIT : label}
      autoFocus
      rows={fieldRowCount(drafts[GOAL_KEYS_ID]?.text ?? openFields.get(GOAL_KEYS_ID)?.seed ?? '', inset, label)}
      onInput={(value: string) => void editDraft(GOAL_KEYS_ID, value)}
      onSubmit={(value: string, submit: { surface: UiPressArgument['surface'] }) =>
        sendTyped(GOAL_KEYS_ID, value, submit.surface)
      }
    />
  )
  /**
   * The goal's text field, as many rows tall as `fieldRowCount` gives, over its buttons, `inset` cells in from the
   * head's column: the mark column under a met goal. Submitting sets the typed goal. When the prompt kept the keys, a
   * line under it says to click it.
   */
  const field = (inset: number, page: StatusPage): Drawn[] =>
    Input === null
      ? []
      : [
          uncounted(
            fieldOverButtons(
              { look, Box },
              'goal-field',
              goalInput(Input, inset, submitLabel(page)),
              fieldKeyRow(
                `${GOAL_KEYS_ID}-field`,
                inFieldOrder({ leave: cancel, submit: save(goalSubmitLabel(page)) }),
              ),
              { desktopPt: fieldPt(inset), textColumns: textColumns(inset), fieldColumns: fieldColumns(inset) },
            ),
          ),
          ...(paneState.fieldWithoutKeys === GOAL_KEYS_ID ? [paragraph('goal-field-click', ROW_COPY.clickField)] : []),
        ]

  return { field }
}
