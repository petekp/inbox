import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { shortAgo } from '../../core/view/rows'
import { scopedNodeTitle, type ScopedStatusNode, type ScopedView } from '../../core/view/scoped-view'
import { scopedStatusRows } from '../../core/view/scoped-status'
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
  return scopedStatusRows(view, showQuietStatus).map((row): Block => {
    if (row.kind === 'quiet') {
      return {
        kind: 'heading',
        id: 'scoped-quiet',
        text: 'Quiet',
        count: row.count,
        mark: null,
        buttons: [
          button('scoped-quiet-toggle', row.open ? 'Hide' : 'Show', 'quiet', {
            is: 'view',
            change: { toggleFold: 'scoped-quiet' },
          }),
        ],
        isLabel: true,
      }
    }

    const { depth, branch, ancestorHasMore } = row
    const tree = pastStrokes(ancestorHasMore)
    if (branch !== null) tree.push({ depth: depth - 1, is: branch })
    if (row.kind === 'ask') {
      const { askRow } = row
      return askRowBlock(askRow, {
        ui: asks.ui,
        isSelected: asks.ui.selectedKey === askBlockId(askRow),
        actions: asks.actions,
        entry: asks.lookup(askRow.sessionKey),
        age: shortAgo(Math.max(0, asks.now - askRow.ask.at)),
        context: null,
        depth,
        tree,
      })
    }
    if (row.kind === 'delegate') {
      const { delegate } = row
      const tone: Tone = delegate.status === 'blocked' ? 'needsYou' : delegate.status === 'working' ? 'working' : 'done'
      return {
        kind: 'status',
        id: row.id,
        depth,
        mark: {
          text: delegate.status === 'working' ? '●' : delegate.status === 'blocked' ? '!' : '✓',
          tone,
          isRunning: delegate.status === 'working',
        },
        name: delegate.name,
        isBold: false,
        nameLevel: 'muted',
        stall: null,
        under: delegate.summary ? [{ text: delegate.summary, level: 'muted' }] : [],
        buttons: [],
        tree,
      }
    }
    const { node } = row
    if (row.childCount > 0) tree.push({ depth, is: 'down' })
    const under: { text: string; level: 'muted' | 'faint' }[] = []
    if (node.orphanedUnder) {
      under.push({ text: `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`, level: 'muted' })
    }
    if (node.goal) under.push({ text: node.goal, level: 'muted' })
    else if (node.head?.title) under.push({ text: node.head.title, level: 'muted' })

    return {
      kind: 'status',
      id: row.id,
      depth: node.depth,
      mark: nodeMark(node),
      name: scopedNodeTitle(node, view.scope),
      isBold: node.role === 'coordinator' || node.depth === 0,
      nameLevel: node.state === 'ended' ? 'faint' : 'plain',
      stall: node.state === 'unreachable' ? { text: 'unreachable', tone: 'muted' } : null,
      under,
      buttons: [],
      ...(tree.length > 0 ? { tree } : {}),
    }
  })
}
