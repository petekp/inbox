import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { shortAgo } from '../../core/view/rows'
import {
  partitionStatusNodes,
  scopedNodeTitle,
  type ScopedStatusNode,
  type ScopedView,
} from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView, type SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Block, Mark, Tone, TreeStroke } from './blocks'
import { button, emptyBlock } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { askBlockId, askRowBlock, type ScopedRowUi } from './draw-scoped-ask'
import type { CachedSession } from './herdr-provider'

const nodeMark = (node: ScopedStatusNode): Mark => {
  if (node.state === 'stopped' || node.state === 'unreachable') return { text: '!', tone: 'warning', isRunning: false }
  if (node.asks.length > 0 || node.state === 'waiting') return { text: '?', tone: 'needsYou', isRunning: false }
  if (node.state === 'running') return { text: '●', tone: 'working', isRunning: true }
  return { text: '○', tone: 'muted', isRunning: false }
}

const pastStrokes = (ancestors: readonly boolean[]): TreeStroke[] =>
  ancestors.flatMap((hasMore, depth) => (hasMore ? [{ depth, is: 'past' as const }] : []))

/** What a Status tree draws its asks' rows with, as the Asks tab draws them. */
type TreeAsks = {
  ui: ScopedRowUi
  actions: Map<string, ScopedActionTarget>
  lookup: (k: SessionKey) => CachedSession | undefined
  now: number
}

function statusTreeBlocks(
  node: ScopedStatusNode,
  asks: TreeAsks,
  ancestorHasMore: readonly boolean[] = [],
  ownBranch: 'mid' | 'last' | null = null,
  scope?: Scope,
): Block[] {
  const blocks: Block[] = []
  const under: { text: string; level: 'muted' | 'faint' }[] = []
  if (node.orphanedUnder) {
    under.push({ text: `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`, level: 'muted' })
  }
  if (node.goal) under.push({ text: node.goal, level: 'muted' })
  else if (node.head?.title) under.push({ text: node.head.title, level: 'muted' })

  const hasBody = node.asks.length > 0 || node.delegates.length > 0 || node.children.length > 0
  const nodeTree: TreeStroke[] = [...pastStrokes(ancestorHasMore)]
  if (ownBranch !== null && node.depth > 0) nodeTree.push({ depth: node.depth - 1, is: ownBranch })
  if (hasBody) nodeTree.push({ depth: node.depth, is: 'down' })

  blocks.push({
    kind: 'status',
    id: `scoped-node ${node.sessionKey}`,
    depth: node.depth,
    mark: nodeMark(node),
    name: scopedNodeTitle(node, scope),
    isBold: node.role === 'coordinator' || node.depth === 0,
    nameLevel: node.state === 'ended' ? 'faint' : 'plain',
    stall: node.state === 'unreachable' ? { text: 'unreachable', tone: 'muted' } : null,
    under,
    buttons: [],
    ...(nodeTree.length > 0 ? { tree: nodeTree } : {}),
  })

  const childAncestors = ownBranch === null ? ancestorHasMore : [...ancestorHasMore, ownBranch === 'mid']

  for (let i = 0; i < node.asks.length; i++) {
    const askRow = node.asks[i]!
    const isLastBranch = i === node.asks.length - 1 && node.delegates.length === 0 && node.children.length === 0
    blocks.push(
      askRowBlock(askRow, {
        ui: asks.ui,
        isSelected: asks.ui.selectedKey === askBlockId(askRow),
        actions: asks.actions,
        entry: asks.lookup(askRow.sessionKey),
        age: shortAgo(Math.max(0, asks.now - askRow.ask.at)),
        context: null,
        depth: node.depth + 1,
        tree: [...pastStrokes(childAncestors), { depth: node.depth, is: isLastBranch ? 'last' : 'mid' }],
      }),
    )
  }

  for (let i = 0; i < node.delegates.length; i++) {
    const d = node.delegates[i]!
    const isLast = i === node.delegates.length - 1 && node.children.length === 0
    const tone: Tone = d.status === 'blocked' ? 'needsYou' : d.status === 'working' ? 'working' : 'done'
    blocks.push({
      kind: 'status',
      id: `scoped-del ${node.sessionKey} ${d.name} ${i}`,
      depth: node.depth + 1,
      mark: {
        text: d.status === 'working' ? '●' : d.status === 'blocked' ? '!' : '✓',
        tone,
        isRunning: d.status === 'working',
      },
      name: d.name,
      isBold: false,
      nameLevel: 'muted',
      stall: null,
      under: d.summary ? [{ text: d.summary, level: 'muted' }] : [],
      buttons: [],
      tree: [...pastStrokes(childAncestors), { depth: node.depth, is: isLast ? 'last' : 'mid' }],
    })
  }

  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i]!
    const isLastChild = i === node.children.length - 1
    blocks.push(...statusTreeBlocks(child, asks, childAncestors, isLastChild ? 'last' : 'mid', scope))
  }
  return blocks
}

export function degradedBanners(view: ScopedView): BannerView[] {
  if (view.degradedSources.length === 0) return []
  const hosts = view.degradedSources.map(d => d.host).join(', ')
  return [
    {
      kind: 'update-failed',
      tone: 'warning',
      lead: `Can't reach ${hosts}.`,
      body: 'Showing the last published state for unreachable sessions. Nothing else is marked clear until they answer.',
    },
  ]
}

function emptyScopedSessionView(view: ScopedView, now: number): SessionView {
  const base = sessionView(emptySession(), now, 5_000, NO_HOLDS)
  return {
    ...base,
    sync: {
      ...base.sync,
      ledger: view.degradedSources.length > 0 ? { is: 'unavailable', why: 'read-failed' } : base.sync.ledger,
    },
    statusPage: {
      ...base.statusPage,
      isEmpty: view.status.nodes.length === 0,
    },
  }
}

export function emptyTabBlock(view: ScopedView, tab: ShownTab, now: number): Block | null {
  const look: Parameters<typeof emptyTab>[1] =
    tab === 'overview'
      ? { tab: 'overview', isGoalFieldOpen: false }
      : tab === 'prs'
        ? { tab: 'prs', place: 'scope', drawn: view.prs.length, isFetchingPrs: false }
        : {
            tab,
            agent: 'Agents',
            drawn: tab === 'needsYou' ? view.asks.length : view.findings.length,
            hasBlocker: false,
          }
  const empty = emptyTab(emptyScopedSessionView(view, now), look)
  if (!empty) return null
  return emptyBlock(tab, empty)
}

export function drawScopedStatus(view: ScopedView, showQuietStatus: boolean, asks: TreeAsks): Block[] {
  const treeOf = (n: ScopedStatusNode) => statusTreeBlocks(n, asks, [], null, view.scope)
  if (view.scope.kind === 'session') return view.status.nodes.flatMap(treeOf)
  const { active, quiet } = partitionStatusNodes(view.status.nodes)
  if (active.length === 0 && quiet.length <= 1) return view.status.nodes.flatMap(treeOf)
  const blocks = active.flatMap(treeOf)
  if (quiet.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'scoped-quiet',
      text: 'Quiet',
      count: quiet.length,
      mark: null,
      buttons: [
        button('scoped-quiet-toggle', showQuietStatus ? 'Hide' : 'Show', 'quiet', {
          is: 'view',
          change: { toggleFold: 'scoped-quiet' },
        }),
      ],
      isLabel: true,
    })
    if (showQuietStatus) blocks.push(...quiet.flatMap(treeOf))
  }
  return blocks
}
