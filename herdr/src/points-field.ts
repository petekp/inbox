import type { UiEvent } from '../../core/view/ui-controller-types'

/** Selects question `id` on Asks and opens the window of its points. */
export const openPointsEvents = (id: string): UiEvent[] => [
  { type: 'show-row', tab: 'needsYou', id, by: 'click' },
  { type: 'open-points', id },
]
