import type { StepsFold } from '../../core/view/steps-other'

export const statusRowMotion = (id: string) => `status-${id}`
export const goalLineMotion = (id: string) => `goal-${id}`

/** The motion key of a row in fold `fold`. It names the fold, since work can move from one open fold to another. */
export const foldedRowMotion = (fold: string) => (id: string) => `folded-${fold}-${id}`

const DONE_FOLD: StepsFold['id'] = 'steps-done'
const DONE_ROW = foldedRowMotion(DONE_FOLD)('')
const STEP = goalLineMotion('')

/**
 * The motion key of the row that draws the same step in the other list: the steps left, or the open fold of finished
 * ones. A step that finishes leaves one row and enters the other (`moveLines`). Null for any other key.
 */
export function otherListKey(motion: string): string | null {
  if (motion.startsWith(DONE_ROW)) return goalLineMotion(motion.slice(DONE_ROW.length))
  if (motion.startsWith(STEP)) return DONE_ROW + motion.slice(STEP.length)

  return null
}
