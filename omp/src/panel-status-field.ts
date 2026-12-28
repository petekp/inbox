import { ROW_COPY } from '../../core/view/rows'
import type { Draw } from './panel-draw'
import { fieldKeysLine, fieldTextLines } from './panel-text'

/** A text field of the Status page: whose words it holds, its placeholder and the label of its submit key. */
type StatusField = { id: string; placeholder: string; submit: string }

/**
 * A text field of the Status page at column `at`, with the draft in it and the cursor after it, under its placeholder
 * and over its keys.
 */
export function statusFieldLines({ id, placeholder, submit }: StatusField, at: number, d: Draw): string[] {
  const { ui, width, style: s } = d

  return [
    ' '.repeat(at) + s.dim(placeholder.endsWith('?') ? placeholder : `${placeholder}:`),
    ...fieldTextLines(ui.drafts[id]?.text ?? '', at, width, s),
    fieldKeysLine({ leave: ROW_COPY.cancel, submit }, at, width, s),
  ]
}
