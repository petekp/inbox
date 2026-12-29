import { pointsPage } from '../../core/view/points-page'
import type { SessionView } from '../../core/view/session-view'
import type { UiEvent, UiState } from '../../core/view/ui-controller-types'
import { isPointFieldId, openFieldOf } from './points-place'

/** Opens the points of question `id` over its row on Asks. */
export const openPointsEvents = (id: string): UiEvent[] => [
  { type: 'show-row', tab: 'needsYou', id, by: 'click' },
  { type: 'open-points', id },
]

type PointsOf = { ui: UiState; view: SessionView | null }

/** The words the comment field `fieldId` opens with. */
export function pointWords({ ui, view }: PointsOf, fieldId: string): string {
  const page = view && openFieldOf(ui) === fieldId ? pointsPage(ui, view, 'herdr') : null

  return page?.points.find(p => p.field !== null)?.field ?? ''
}

/** What typing `text` in the open field does: `fieldId` is a point's comment, or the row whose reply it is. */
export function typedEvents(ui: UiState, fieldId: string, text: string): UiEvent[] {
  if (!isPointFieldId(fieldId)) return [{ type: 'edit-draft', id: fieldId, text }]

  return openFieldOf(ui) === fieldId ? [{ type: 'point-comment', text }] : []
}

/** What the points page's last line shows, where one of `events` types a comment, which can change it. Else ''. */
export function sendShownBy(events: readonly UiEvent[], { ui, view }: PointsOf): string {
  const isComment = events.some(e => e.type === 'point-comment')
  const page = isComment && view ? pointsPage(ui, view, 'herdr') : null
  if (!page) return ''
  const { send, allGood, okRest, note } = page

  return JSON.stringify([send.label, send.press === null, allGood?.label, allGood?.press === null, okRest?.label, note])
}
