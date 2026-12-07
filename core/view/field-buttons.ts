import type { ActionEmphasis } from './rows'

/**
 * What an open text field's buttons do, in the order every look draws them on the row under the field, at its right
 * edge: the way out, Cancel or Discard, then the submit, Send or the goal's Save.
 */
const FIELD_ORDER = ['leave', 'submit'] as const

type FieldButtonRole = (typeof FIELD_ORDER)[number]

/** The submit is primary, so it stands out more than the way out. */
export const FIELD_EMPHASIS = { leave: 'normal', submit: 'primary' } as const satisfies Record<
  FieldButtonRole,
  ActionEmphasis
>

/** A field's buttons in the order `FIELD_ORDER` gives. */
export const inFieldOrder = <T>(buttons: Record<FieldButtonRole, T>): T[] => FIELD_ORDER.map(role => buttons[role])
