import type { UiState } from '../../core/view/ui-controller-types'

/** The points page's name in the bar. */
export const POINTS_TITLE = 'Points'

/** Names the comment field of the point `name` of question `id`, as a row's id names its reply field. */
export const pointFieldId = (id: string, name: string): string => `point ${id} ${name}`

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
