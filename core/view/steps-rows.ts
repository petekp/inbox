import { isPrKeyPress } from './held-cancel'
import { seenWorkIds } from './status-page'
import type { StatusRow } from './status-page'
import type { PrLine, PrLinePress } from './pr-line'
import type { StepsPage } from './steps-left'
import type { StepsFold } from './steps-other'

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

/** `page` with each PR line as `lineOf` gives it. */
export function withPrLines(page: StepsPage, lineOf: (pr: PrLine) => PrLine): StepsPage {
  const drawn = <T extends { rows: StatusRow[] }>(part: T): T => ({
    ...part,
    rows: part.rows.map(r => (r.kind === 'subject' && r.prs ? { ...r, prs: r.prs.map(lineOf) } : r)),
  })
  const { steps, other, otherPrs } = page

  return {
    ...page,
    steps: steps.map(s => ({ ...s, prs: s.prs.map(lineOf) })),
    other: other && { ...drawn(other), folds: other.folds.map(drawn) },
    otherPrs: otherPrs && { ...otherPrs, prs: otherPrs.prs.map(lineOf) },
  }
}

/** Every PR line of the page, in draw order, those behind a fold too. */
export function prLinesOn({ steps, other, otherPrs }: StepsPage): PrLine[] {
  const rows = [...(other?.rows ?? []), ...(other?.folds ?? []).flatMap(f => f.rows)]

  return [
    ...steps.flatMap(s => s.prs),
    ...rows.flatMap(r => (r.kind === 'subject' ? (r.prs ?? []) : [])),
    ...(otherPrs?.prs ?? []),
  ]
}

/** `page` with each PR's state and button where the page first draws it. A later place shows only its number. */
export function withStatesOnce(page: StepsPage): StepsPage {
  const firstIds = new Map(
    prLinesOn(page)
      .toReversed()
      .map(pr => [pr.ref, pr.id]),
  )

  return withPrLines(page, pr => (firstIds.get(pr.ref) === pr.id ? pr : { ...pr, state: null, key: null }))
}

/** `page` with only the PR buttons whose press the session's host takes. Each look opens a PR itself, so its number stays. */
export const withPrButtons = (
  page: StepsPage,
  isTaken: (action: PrLinePress['action'] | 'undo') => boolean,
): StepsPage =>
  withPrLines(page, pr => {
    const press = pr.key?.press
    const isShown = press !== undefined && isPrKeyPress(press) && isTaken(press.action)

    return isShown ? pr : { ...pr, key: null }
  })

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
