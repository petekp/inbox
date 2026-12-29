import { foldedText } from '../../core/domain/ask-words'
import type { UiState } from '../../core/view/ui-controller-types'

/** The points page's name in the bar. */
export const POINTS_TITLE = 'Points'

/** What a comment field's id starts with. A row's id holds no space. */
const POINT_FIELD = 'point '

/**
 * Names the comment field of the point `name` of question `id`, as a row's id names its reply field. It stays the same
 * when the agent changes only the capitals of the name.
 */
export const pointFieldId = (id: string, name: string): string => `${POINT_FIELD}${id} ${foldedText(name)}`

export const isPointFieldId = (fieldId: string): boolean => fieldId.startsWith(POINT_FIELD)

/** The text field open in `ui`: a point's comment, or a row's reply. Null while none is. */
export function openFieldOf({ pointsPage, typing }: UiState): string | null {
  return pointsPage?.field ? pointFieldId(pointsPage.id, pointsPage.field.name) : typing
}

/** `ui` with its text field closed. The field's words stay in the draft. */
export const withoutField = (ui: UiState): UiState => ({
  ...ui,
  typing: null,
  pointsPage: ui.pointsPage ? { ...ui.pointsPage, field: null } : null,
})
