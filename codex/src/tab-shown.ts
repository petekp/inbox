/** The attribute a Status row carries, naming the subjects and delegates it stands for, by id, separated by spaces. */
export const WORK_ATTRIBUTE = 'data-work'

/**
 * The subjects and delegates of the rows whose first line is on screen: each row's box starts inside the window, which is
 * `viewHeight` tall. `work` is the row's `WORK_ATTRIBUTE`.
 */
export function rowsInView(rows: { work: string; top: number }[], viewHeight: number): string[] {
  return rows.filter(r => r.top >= 0 && r.top < viewHeight).flatMap(r => r.work.split(' ').filter(Boolean))
}

/** When the tab had each subject and delegate of the Status on screen since its last view request, by its id. */
const shown = new Map<string, number>()

/** The Status's subjects and delegates `ids` are on screen at `now`. */
export function noteShownRows(ids: string[], now: number) {
  for (const id of ids) shown.set(id, now)
}

/** The rows the tab had on screen since its last view request, for the next one. The request after starts with none. */
export function takeShownRows(): Record<string, number> {
  const rows = Object.fromEntries(shown)
  shown.clear()

  return rows
}
