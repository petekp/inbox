/**
 * A listed row, whether it waits on the person, and what keeps every rule here from opening it for them: they collapsed
 * it, or responded to it as it reads now.
 */
export type RowWait = {
  id: string
  isWaiting: boolean
  isCollapsed?: boolean
  hasResponse?: boolean
  isHeld?: boolean
}

export const opensByItself = (r: Omit<RowWait, 'id'>): boolean => r.isWaiting && !r.isCollapsed && !r.hasResponse

export function firstWaiting(rows: RowWait[], among?: ReadonlySet<string>): string | null {
  return rows.find(row => opensByItself(row) && (!among || among.has(row.id)))?.id ?? null
}

/**
 * The row to hold open once `added` arrive, or null to leave the cursor as it is. With no row picked, `picked` null,
 * it is the row open before they came (`keptOpen`). With the picked row collapsed, or held for a reply the agent closed
 * under it, it is the first new row that waits: a new ask goes before a draft on a closed row.
 */
export function openOnArrival(rows: RowWait[], picked: string | null, added: readonly string[]): string | null {
  if (added.length === 0) return null
  if (picked === null) return keptOpen(rows, added)

  const current = rows.find(row => row.id === picked)
  if (!current?.isCollapsed && !current?.isHeld) return null

  return firstWaiting(rows, new Set(added))
}

/**
 * With no row picked, `wasOpen`, the row that opened by itself at the last read, while it waits and another row would now
 * open in its place, as when the agent rewrites a question above it. Null when nothing would move.
 */
export function stillOpen(rows: RowWait[], wasOpen: string | null | undefined): string | null {
  const row = rows.find(r => r.id === wasOpen)
  if (!row?.isWaiting || row.isCollapsed) return null

  return firstWaiting(rows) === row.id ? null : row.id
}

/**
 * With no row picked and none that opens by itself, the first row to wait on the person again since the last read, which
 * listed `wasWaiting`, because its message was not sent or may not have been, as `isUnsent` says. Every other rule here
 * passes over it, as over any row they responded to.
 */
export function firstUnsent(
  rows: RowWait[],
  wasWaiting: readonly string[] | undefined,
  isUnsent: (id: string) => boolean,
): string | null {
  if (firstWaiting(rows) !== null || wasWaiting === undefined) return null

  return rows.find(r => r.isWaiting && !r.isCollapsed && !wasWaiting.includes(r.id) && isUnsent(r.id))?.id ?? null
}

export function keptOpen(rows: RowWait[], added: readonly string[]): string | null {
  const arrivals = new Set(added)
  return rows.find(row => opensByItself(row) && !arrivals.has(row.id))?.id ?? null
}

/** The first row that opens at or after `index`, else the nearest before it. */
export function nextToOpen(rows: RowWait[], index: number): { id: string | null; index: number } {
  const opening = rows.flatMap((r, i) => (opensByItself(r) ? [{ id: r.id, index: i }] : []))

  return opening.find(r => r.index >= index) ?? opening.findLast(r => r.index < index) ?? { id: null, index: -1 }
}

/**
 * The row that opens once the person settled the one at `index`, or the one that was there: the first after it that opens
 * by itself, else the first from the top, which they skipped.
 */
export function nextInRun(rows: RowWait[], index: number): string | null {
  const next = rows.slice(index).find(opensByItself) ?? rows.find(opensByItself)

  return next?.id ?? null
}

export function rowAfterClose(rows: RowWait[], closedId: string): string | null {
  const at = rows.findIndex(r => r.id === closedId)
  if (at < 0) return null
  const others = rows.filter(r => r.id !== closedId)

  return nextToOpen(others, at).id
}
