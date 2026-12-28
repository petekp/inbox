import { seenWorkIds } from './status-page'
import type { StatusRow } from './status-page'
import type { StepsFold, StepsPage } from './steps-left'

type LinkRow = Extract<StatusRow, { kind: 'link' }>

/** Every fold line of the page, in draw order. */
export const stepsFolds = ({ done, other }: StepsPage): StepsFold[] => [
  ...(done === null ? [] : [done]),
  ...(other?.folds ?? []),
]

/** The rows the page draws whatever its folds do: those under each step, then those of its parts. */
export const rowsOutsideFolds = ({ steps, needsYou, notIn, other }: StepsPage): StatusRow[] => [
  ...steps.flatMap(s => s.rows),
  ...(needsYou?.rows ?? []),
  ...(notIn?.rows ?? []),
  ...(other?.rows ?? []),
]

/** `page` with each PR and issue line as `linkOf` gives it. */
export function withLinkRows(page: StepsPage, linkOf: (row: LinkRow) => LinkRow): StepsPage {
  const linked = <T extends { rows: StatusRow[] }>(part: T): T => ({
    ...part,
    rows: part.rows.map(r => (r.kind === 'link' ? linkOf(r) : r)),
  })
  const { steps, done, needsYou, notIn, other } = page

  return {
    ...page,
    steps: steps.map(linked),
    done: done && linked(done),
    needsYou: needsYou && linked(needsYou),
    notIn: notIn && linked(notIn),
    other: other && { ...linked(other), folds: other.folds.map(linked) },
  }
}

/** `page` with no Ask again on its PR lines, for a session whose host does not take that press. */
export const withoutReviewAsks = (page: StepsPage): StepsPage =>
  withLinkRows(page, row => (row.review ? { ...row, review: { askAgain: null } } : row))

/** The steps, work and delegates a look counts as seen while each line of the page is on screen, by the line's id. */
export function seenByLine(page: StepsPage): Map<string, string[]> {
  const rows = [...rowsOutsideFolds(page), ...stepsFolds(page).flatMap(f => f.rows)]

  return new Map<string, string[]>([
    ...page.steps.map((s): [string, string[]] => [s.id, [s.id]]),
    ...rows.map((r): [string, string[]] => [r.id, seenWorkIds(r)]),
  ])
}

/** Whether a mark on the page runs, counting the rows behind a shut fold, since each look keeps its own open folds. */
export function hasRunningStep(page: StepsPage): boolean {
  const rows = [...rowsOutsideFolds(page), ...stepsFolds(page).flatMap(f => f.rows)]

  return (
    page.steps.some(s => s.isRunning) || rows.some(r => (r.kind === 'subject' || r.kind === 'child') && r.isRunning)
  )
}
