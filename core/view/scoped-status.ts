import type { SummaryDelegate } from '../domain/session-tree'
import { partitionStatusNodes, type ScopedAskRow, type ScopedStatusNode, type ScopedView } from './scoped-view'

type Position = {
  depth: number
  branch: 'mid' | 'last' | null
  ancestorHasMore: readonly boolean[]
}

/** A session's mark. With `areAsksListed`, the rows under it say what waits, so its mark says only what it does. */
export function sessionMark(node: ScopedStatusNode, areAsksListed = false) {
  if (node.state === 'stopped' || node.state === 'unreachable')
    return { text: '!', tone: 'warning', isRunning: false } as const
  if (!areAsksListed && (node.asks.length > 0 || node.state === 'waiting'))
    return { text: '?', tone: 'needsYou', isRunning: false } as const
  if (node.state === 'running') return { text: '●', tone: 'working', isRunning: true } as const
  return { text: '○', tone: 'muted', isRunning: false } as const
}

export function delegateMark({ status }: Pick<SummaryDelegate, 'status'>) {
  if (status === 'working') return { text: '●', tone: 'working', isRunning: true } as const
  if (status === 'blocked') return { text: '!', tone: 'needsYou', isRunning: false } as const
  return { text: '✓', tone: 'done', isRunning: false } as const
}

type StatusRow =
  | { kind: 'quiet'; count: number; open: boolean }
  | (Position & {
      kind: 'session'
      id: string
      node: ScopedStatusNode
      childCount: number
      mark: ReturnType<typeof sessionMark>
      bold: boolean
    })
  | (Position & { kind: 'ask'; askRow: ScopedAskRow })
  | (Position & {
      kind: 'delegate'
      id: string
      delegate: SummaryDelegate
      mark: ReturnType<typeof delegateMark>
    })

/** The id of the fold that holds a Group, Fleet or All page's quiet sessions. Saved fold state stores it. */
export const SCOPED_QUIET_FOLD_ID = 'scoped-quiet'

export function scopedTreeRows(nodes: readonly ScopedStatusNode[], inlineAsks: boolean): StatusRow[] {
  const rows: StatusRow[] = []

  function visit(node: ScopedStatusNode, branch: Position['branch'], ancestorHasMore: readonly boolean[]) {
    const { depth, delegates, children } = node
    const asks = inlineAsks ? node.asks : []
    const childCount = asks.length + delegates.length + children.length
    rows.push({
      kind: 'session',
      id: `scoped-node ${node.sessionKey}`,
      node,
      mark: sessionMark(node),
      bold: node.role === 'coordinator' || depth === 0,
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
      rows.push({
        kind: 'delegate',
        id,
        delegate,
        mark: delegateMark(delegate),
        depth: depth + 1,
        branch: nextBranch(),
        ancestorHasMore: ancestors,
      })
    }
    for (const child of children) visit(child, nextBranch(), ancestors)
  }

  for (const node of nodes) visit(node, null, [])
  return rows
}

export function scopedStatusRows(view: ScopedView, quietOpen: boolean): StatusRow[] {
  const { nodes } = view.status
  if (view.scope.kind === 'session') return scopedTreeRows(nodes, true)
  const { active, quiet } = partitionStatusNodes(nodes)
  const rows = scopedTreeRows(active, true)
  const foldQuiet = quiet.length > 0 && (active.length > 0 || quiet.length > 1)
  if (foldQuiet) rows.push({ kind: 'quiet', count: quiet.length, open: quietOpen })
  if (!foldQuiet || quietOpen) rows.push(...scopedTreeRows(quiet, true))
  return rows
}

/** The folds `rows`, a scoped Status as `scopedStatusRows` lists it, draws, by id. */
export function scopedStatusFolds(rows: readonly StatusRow[]): string[] {
  return rows.some(r => r.kind === 'quiet') ? [SCOPED_QUIET_FOLD_ID] : []
}
