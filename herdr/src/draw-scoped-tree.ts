import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { shortAgo } from '../../core/view/rows'
import { degradedNotices } from '../../core/view/degraded'
import { scopedNodeTitle, type ScopedStatusNode, type ScopedView } from '../../core/view/scoped-view'
import { scopedAskId } from '../../core/view/scoped-plan'
import { SCOPED_QUIET_FOLD_ID, scopedStatusRows, scopedTreeRows } from '../../core/view/scoped-status'
import { emptySession } from '../../core/view/session-files'
import { sessionView, type SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Block, Button, TreeStroke } from './blocks'
import { button, emptyBlock } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import { askRowBlock, type ScopedRowUi } from './draw-scoped-ask'
import type { CachedSession } from './herdr-provider'

const pastStrokes = (ancestors: readonly boolean[]): TreeStroke[] =>
  ancestors.flatMap((hasMore, depth) => (hasMore ? [{ depth, is: 'past' as const }] : []))

/** What a Status tree draws its asks' rows with, as the Asks tab draws them. */
type TreeAsks = {
  ui: ScopedRowUi
  actions: Map<string, ScopedActionTarget>
  lookup: (k: SessionKey) => CachedSession | undefined
  now: number
  section?: readonly ScopedStatusNode[]
}

/**
 * A notice on a page of several sessions. Its `id` holds while its text changes and other notices come and go. `cause`
 * is its block's, for a text with a passing time.
 */
export type PageBanner = BannerView & { id: string; cause?: string }

/** A page's notices as the first blocks of its list, so a tall stack of them scrolls with the rows and the footer stays. */
export const bannerBlocks = (banners: readonly PageBanner[]): Block[] =>
  banners.map(banner => ({
    kind: 'banner',
    id: `page-banner-${banner.id}`,
    banner,
    ...(banner.cause !== undefined && { cause: banner.cause }),
    buttons: [],
    feedback: null,
  }))

export function degradedBanners(view: ScopedView): PageBanner[] {
  return degradedNotices(view.degradedSources).map(notice => ({ kind: 'update-failed', tone: 'warning', ...notice }))
}

/** A banner whose kind the page shows once, which its kind identifies. */
export const onlyOfItsKind = (banner: BannerView): PageBanner => ({ ...banner, id: banner.kind })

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
        ? {
            tab: 'prs',
            place: 'scope',
            drawn: view.prs.length,
            isFetchingPrs: false,
            unreadSessions: view.unreadSessions,
          }
        : {
            tab,
            agent: null,
            drawn: tab === 'needsYou' ? view.asks.length : view.findings.length,
            hasBlocker: false,
            unreadSessions: view.unreadSessions,
          }
  const empty = emptyTab(emptyScopedSessionView(view, now), look)
  if (!empty) return null
  return emptyBlock(tab, empty)
}

export function drawScopedStatus(view: ScopedView, showQuietStatus: boolean, asks: TreeAsks): Block[] {
  const rows = asks.section ? scopedTreeRows(asks.section, false) : scopedStatusRows(view, showQuietStatus)
  return rows.map((row): Block => {
    if (row.kind === 'quiet') {
      return {
        kind: 'heading',
        id: SCOPED_QUIET_FOLD_ID,
        text: 'Quiet',
        count: row.count,
        mark: null,
        buttons: [
          button('scoped-quiet-toggle', row.open ? 'Hide' : 'Show', 'quiet', {
            is: 'view',
            change: { toggleFold: SCOPED_QUIET_FOLD_ID },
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
        isSelected: asks.ui.selectedKey === scopedAskId(askRow),
        actions: asks.actions,
        entry: asks.lookup(askRow.sessionKey),
        age: askRow.ask.at > 0 ? shortAgo(Math.max(0, asks.now - askRow.ask.at)) : null,
        context: null,
        depth,
        tree,
      })
    }
    if (row.kind === 'delegate') {
      const { delegate } = row
      return {
        kind: 'status',
        id: row.id,
        depth,
        mark: row.mark,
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
    const terminal = asks.section ? asks.lookup(node.sessionKey)?.terminal : null
    let click: Button | undefined
    if (terminal) {
      const id = `scoped-node-focus:${node.sessionKey}`
      asks.actions.set(id, {
        id,
        sessionKey: node.sessionKey,
        label: 'Go to session',
        preconditions: [],
        focusTerminal: terminal,
      })
      click = button(id, 'Go to session', 'quiet', { is: 'focusTerminal' })
    }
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
      mark: row.mark,
      name: scopedNodeTitle(node, view.scope),
      isBold: row.bold,
      nameLevel: node.state === 'ended' ? 'faint' : 'plain',
      stall:
        node.state === 'unreachable'
          ? { text: 'unreachable', tone: 'muted' }
          : node.isUnread
            ? { text: 'reading', tone: 'muted' }
            : null,
      under,
      buttons: [],
      ...(click ? { click } : {}),
      ...(tree.length > 0 ? { tree } : {}),
    }
  })
}
