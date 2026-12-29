type Placed = { id: string; group: string; form: string }

/**
 * The rows that cannot slide to their new place without passing over another row, or that go to another group. Each
 * leaves its old place and arrives in the new one. When two rows of one group would pass, a row that takes a new form
 * goes first, and a row that stays open stays in place, since its reply may hold the focus.
 */
export function crossingRows(before: readonly Placed[], after: readonly Placed[]): ReadonlySet<string> {
  const oldAt = new Map(before.map((row, at) => [row.id, { at, ...row }]))
  const kept = after.flatMap((row, at) => {
    const old = oldAt.get(row.id)
    if (!old) return []
    const isNewForm = old.form !== row.form
    return [
      {
        id: row.id,
        at,
        oldAt: old.at,
        isNewForm,
        isKept: row.form === 'open' && !isNewForm,
        group: row.group,
        oldGroup: old.group,
      },
    ]
  })
  const crossing = new Set(kept.filter(row => row.group !== row.oldGroup).map(row => row.id))
  for (;;) {
    const left = kept.filter(row => !crossing.has(row.id))
    const passing = left
      .map(row => ({ row, count: left.filter(other => (row.at - other.at) * (row.oldAt - other.oldAt) < 0).length }))
      .filter(({ count }) => count > 0)
    const rank = ({ isNewForm, isKept }: { isNewForm: boolean; isKept: boolean }) => (isKept ? 0 : isNewForm ? 2 : 1)
    const [first] = passing.sort((a, b) => rank(b.row) - rank(a.row) || b.count - a.count)
    if (!first) return crossing
    crossing.add(first.row.id)
  }
}

/** The same for the lines of pull requests, where `group` is the pull request: one that moves takes its lines along. */
export function crossingPrLines(before: readonly Placed[], after: readonly Placed[]): ReadonlySet<string> {
  const heads = (lines: readonly Placed[]) =>
    lines.filter(line => line.id === line.group).map(line => ({ ...line, group: '' }))
  const moved = crossingRows(heads(before), heads(after))
  const staying = (lines: readonly Placed[]) => lines.filter(line => !moved.has(line.group))
  const passing = crossingRows(staying(before), staying(after))
  return new Set(after.filter(line => moved.has(line.group) || passing.has(line.id)).map(line => line.id))
}
