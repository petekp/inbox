import { isFirstLineClear } from '../../core/view/scroll-fades'

/** The attribute a Status row carries, naming the subjects and delegates it stands for, by id, separated by spaces. */
export const WORK_ATTRIBUTE = 'data-work'

/** The attribute the line of a choice the agent made alone carries, naming the choice. */
export const CHOICE_ATTRIBUTE = 'data-choice'

/**
 * The subjects and delegates of the rows whose first line can be read: it lies whole in `view`, the part of the list's
 * window clear of the fades that show. `work` is the row's `WORK_ATTRIBUTE`.
 */
export function rowsInView(rows: { work: string; top: number }[], view: { top: number; bottom: number }): string[] {
  return rows.filter(r => isFirstLineClear(r.top, view)).flatMap(r => r.work.split(' ').filter(Boolean))
}

/** When the tab had each subject, delegate and listed choice of the Status on screen since its last view request, by its id. */
const shown = new Map<string, number>()

/** The Status's subjects and delegates `ids`, or choices its open list showed, are on screen at `now`. */
export function noteShownRows(ids: string[], now: number) {
  for (const id of ids) shown.set(id, now)
}

/** The rows the tab had on screen since its last view request, for the next one. The request after starts with none. */
export function takeShownRows(): Record<string, number> {
  const rows = Object.fromEntries(shown)
  shown.clear()

  return rows
}
