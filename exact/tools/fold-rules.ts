import { viewLimitError } from '../view-limits'
import { foldAll } from '../../core/view/fold-all'
import type { changeFolds as ChangeFolds } from '../client-shared'

export const changeFolds: typeof ChangeFolds = ([signature, session, plan, place, mode]) => {
  if (!['toggle', 'open', 'close'].includes(mode)) throw new Error('Unknown fold action.')
  const change = foldAll(
    plan,
    { statusUnfolded: place.folds, collapsed: place.collapsed },
    mode === 'toggle' ? null : mode === 'open',
  )
  const collapsed = new Set(place.collapsed)
  const records = new Map(place.collapses.map(entry => [entry.id, entry.value]))
  const captures = new Map(plan.records.map(entry => [entry.id, entry.value]))
  for (const row of change.collapses) {
    const capture = captures.get(row.id)
    if (row.isCollapsed && capture) {
      collapsed.add(row.id)
      records.set(row.id, capture)
    } else {
      collapsed.delete(row.id)
      records.delete(row.id)
    }
  }
  const result = {
    signature,
    session,
    error: '',
    folds: change.statusUnfolded,
    collapsed: [...collapsed],
    collapses: [...records].filter(([id]) => collapsed.has(id)).map(([id, value]) => ({ id, value })),
  }
  const error = viewLimitError(result)
  return error
    ? { signature, session, error, folds: place.folds, collapsed: place.collapsed, collapses: place.collapses }
    : result
}
