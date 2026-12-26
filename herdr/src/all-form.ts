import type { ListScreen } from './draw-all'
import type { ScopedDrawResult } from './draw-scoped'
import type { PageRows } from './draw-scoped-rows'
import type { ShownOrder } from '../../core/view/scoped-cards'
import type { ScopedStatusNode } from '../../core/view/scoped-view'

/** What All draws above its PRs, Finds and Quiet. */
export type AllForm = {
  /** What the cursor stops on, in the order drawn. */
  stopIds: string[]
  /** The row that opens before the person moves the cursor. */
  firstRowId: string | null
  /** The sessions with no open work, which All folds away. */
  quiet: readonly ScopedStatusNode[]
  order: ShownOrder
  draw: (rows: PageRows) => Pick<ScopedDrawResult, 'blocks' | 'resumeAll'>
}

export type AllFormOf = (o: ListScreen) => AllForm

/**
 * Which form All takes. People get the list. The cards wait here for the next version's All page, which deletes this
 * switch and the form it does not use.
 */
export const ALL_FORM: { shown: 'list' | 'cards' } = { shown: 'list' }
