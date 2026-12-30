import { FIELD_EMPHASIS } from '../../core/view/field-buttons'
import { ROW_COPY } from '../../core/view/rows'
import { GOAL_FIELD, GOAL_KEYS_ID, goalSubmitLabel } from '../../core/view/status-keys'
import type { StatusPage } from '../../core/view/status-page'
import { FieldKeys, keyClass, TextField } from './row-actions'
import { outOn } from './tab-press'
import { tabState } from './tab-state'
import { dispatch, pressRow } from './tab-ui'

/** A text field of the Status page, with its submit button and Cancel. Its draft stays until its words arrive. */
export function StatusField({ id, hint, submit }: { id: string; hint: string; submit: string }) {
  const draft = () => tabState.ui.drafts[id]?.text ?? ''
  const isOut = outOn(id) !== null
  const outClass = isOut ? ' out' : ''

  return (
    <div class="actions">
      <form
        class="goal-field"
        onSubmit={e => {
          e.preventDefault()
          const text = draft().trim()
          if (text && !isOut) pressRow({ action: 'type', id, text }, 'key')
        }}
      >
        <TextField
          id={id}
          value={draft()}
          hint={hint}
          onDraft={(text, isResized) => dispatch([{ type: 'edit-draft', id, text }], { isDrawn: isResized })}
        />
        <FieldKeys
          submit={
            <button type="submit" class={`${keyClass(FIELD_EMPHASIS.submit)}${outClass}`} disabled={isOut}>
              <span class="key-label">{submit}</span>
            </button>
          }
          leave={
            <button
              type="button"
              class={`${keyClass(FIELD_EMPHASIS.leave)}${outClass}`}
              disabled={isOut}
              onClick={() => dispatch([{ type: 'close-field', id, isDiscard: false }])}
            >
              <span class="key-label">{ROW_COPY.cancel}</span>
            </button>
          }
        />
      </form>
    </div>
  )
}

export const GoalField = ({ page }: { page: StatusPage }) => (
  <StatusField id={GOAL_KEYS_ID} hint={GOAL_FIELD.placeholder} submit={goalSubmitLabel(page)} />
)
