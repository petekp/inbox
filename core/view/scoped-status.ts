import type { SummaryDelegate } from '../domain/session-tree'
import { partitionStatusNodes, type ScopedAskRow, type ScopedStatusNode, type ScopedView } from './scoped-view'

type Position = {
  depth: number
  branch: 'mid' | 'last' | null
  ancestorHasMore: readonly boolean[]
}

type StatusRow =
  | { kind: 'quiet'; count: number; open: boolean }
  | (Position & { kind: 'session'; id: string; node: ScopedStatusNode; childCount: number })
  | (Position & { kind: 'ask'; askRow: ScopedAskRow })
  | (Position & { kind: 'delegate'; id: string; delegate: SummaryDelegate })

export function scopedStatusRows(view: ScopedView, quietOpen: boolean): StatusRow[] {
  const rows: StatusRow[] = []

  function visit(node: ScopedStatusNode, branch: Position['branch'], ancestorHasMore: readonly boolean[]) {
    const { depth, asks, delegates, children } = node
    const childCount = asks.length + delegates.length + children.length
    rows.push({
      kind: 'session',
      id: `scoped-node ${node.sessionKey}`,
      node,
      depth,
      branch,
      ancestorHasMore,
      childCount,
    })

    const ancestors = branch === null ? ancestorHasMore : [...ancestorHasMore, branch === 'mid']
    let remaining = childCount
    const nextBranch = (): 'last' | 'mid' => {
      remaining -= 1
      return remaining === 0 ? 'last' : 'mid'
    }
    for (const askRow of asks) {
      rows.push({ kind: 'ask', askRow, depth: depth + 1, branch: nextBranch(), ancestorHasMore: ancestors })
    }
    for (const [i, delegate] of delegates.entries()) {
      const id = `scoped-del ${node.sessionKey} ${delegate.name} ${i}`
      rows.push({ kind: 'delegate', id, delegate, depth: depth + 1, branch: nextBranch(), ancestorHasMore: ancestors })
    }
    for (const child of children) visit(child, nextBranch(), ancestors)
  }

  const { nodes } = view.status
  const groups = view.scope.kind === 'session' ? { active: nodes, quiet: [] } : partitionStatusNodes(nodes)
  const { active, quiet } = groups
  for (const node of active) visit(node, null, [])
  const foldQuiet = quiet.length > 0 && (active.length > 0 || quiet.length > 1)
  if (foldQuiet) rows.push({ kind: 'quiet', count: quiet.length, open: quietOpen })
  if (!foldQuiet || quietOpen) {
    for (const node of quiet) visit(node, null, [])
  }
  return rows
}
