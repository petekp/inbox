import { statusSyncText } from '../../core/domain/status-freshness'
import { showsResumeResult } from '../../core/view/scoped-resume'
import type { ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import { bannerOf } from '../../core/view/banners'
import { HOOKS_TRUST_TEXT, isHooksTrust } from '../../core/view/hooks-trust'
import { groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import { partitionStatusNodes, type ScopedView } from '../../core/view/scoped-view'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import { footerError } from '../../core/view/view'
import type { Block } from './blocks'
import { button } from './blocks'
import {
  drawScopedScreen,
  type ScopedActionTarget,
  type ScopedDrawResult,
  type ScopedReplyTarget,
  type ZoomedHeader,
  type ZoomedJump,
} from './draw-scoped'
import { degradedBanners, emptyTabBlock, drawScopedStatus, onlyOfItsKind } from './draw-scoped-tree'
import type { CachedSession } from './herdr-provider'
import { notTakingPressesBanners } from './draw-press-reading'

export function drawAllScreen(o: {
  view: ScopedView
  pageTitle?: string | null
  canEscapeToSession?: boolean
  selectedKey: string | null
  localResults?: ReadonlyMap<string, LocalResult>
  resumeAll?: ResumeAllDraw
  expandedFolds: ReadonlySet<string>
  collapsedRows?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  now: number
  lookup: (key: SessionKey) => CachedSession | undefined
}): ScopedDrawResult {
  const { view, pageTitle, canEscapeToSession = false, selectedKey, expandedFolds, now, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]
  const fleetRootKey = view.scope.kind === 'fleet' ? view.scope.rootKey : null
  if (fleetRootKey) {
    const rootEntry = lookup(fleetRootKey)
    const rootRead = rootEntry?.readable ?? null
    const sync = rootEntry?.view?.statusPage.sync
    const page = sync ? { sync, syncText: statusSyncText(sync, now) } : null
    const ovFail = rootEntry?.view ? footerError('overview', rootEntry.view.status, page) : null
    if (ovFail) {
      const isStaleTime = page?.sync.is === 'stale' && page.sync.why === 'quiet' && ovFail === page.syncText
      const b = bannerOf('update-failed', ovFail)
      if (!banners.some(x => x.kind === b.kind && x.body === b.body))
        banners.push({ ...onlyOfItsKind(b), ...(isStaleTime && { cause: 'quiet' }) })
    }
    const trust = rootRead?.envelope.hooksTrust
    if (isHooksTrust(trust)) {
      const b = bannerOf('hooks-trust', HOOKS_TRUST_TEXT[trust])
      if (!banners.some(x => x.kind === b.kind && x.body === b.body)) banners.push(onlyOfItsKind(b))
    }
  }

  const showPrs = expandedFolds.has('all-prs')
  const showFinds = expandedFolds.has('all-finds')
  const showQuiet = expandedFolds.has(SCOPED_QUIET_FOLD_ID)

  const { active, quiet } = partitionStatusNodes(view.status.nodes, view.scope)
  const rootNode = fleetRootKey ? view.status.nodes.find(n => n.sessionKey === fleetRootKey) : undefined
  const rootSummary = fleetRootKey ? lookup(fleetRootKey)?.summary : undefined
  const subtitle = fleetRootKey
    ? (rootNode?.goal ?? rootNode?.head?.title ?? rootSummary?.goal ?? rootSummary?.head?.title ?? null)
    : null

  const askRowIds =
    view.asks.length > 0 ? groupScopedAsks(view.asks, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`)) : []
  const findingRowIds =
    view.findings.length > 0
      ? groupScopedFindings(view.findings, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`))
      : []
  const selectableIds = showFinds ? [...askRowIds, ...findingRowIds] : askRowIds
  const effectiveSelected =
    selectedKey && selectableIds.includes(selectedKey) ? selectedKey : (selectableIds[0] ?? null)

  const ui = { selectedKey: effectiveSelected, collapsedRows, typing, drafts, pressErrors }
  const section = (tab: 'needsYou' | 'findings' | 'prs') =>
    drawScopedScreen({
      ...ui,
      view,
      tab,
      now,
      lookup,
      section: { actions, replyTargets },
      resumeAll: o.resumeAll,
      localResults: o.localResults,
    })
  const tree = (nodes: typeof active) => drawScopedStatus(view, showQuiet, { ui, actions, lookup, now, section: nodes })
  const showAsks = view.asks.length > 0 || showsResumeResult(o.resumeAll?.press ?? null, now)
  const asks = showAsks ? section('needsYou') : null
  const askBlocks = asks?.blocks ?? []

  const jumps: ZoomedJump[] = []
  if (view.asks.length > 0 && askBlocks[0]) {
    jumps.push({
      id: 'jump-asks',
      label: 'Asks',
      count: view.asks.length,
      targetBlockId: askBlocks[0].id,
      selectRow: askRowIds[0],
      foldId: null,
    })
  }
  if (active.length > 0) {
    jumps.push({ id: 'jump-active', label: 'Active', count: active.length, targetBlockId: 'all-active', foldId: null })
  }
  if (view.prs.length > 0) {
    jumps.push({ id: 'jump-prs', label: 'PRs', count: view.prs.length, targetBlockId: 'all-prs', foldId: 'all-prs' })
  }
  if (view.findings.length > 0) {
    jumps.push({
      id: 'jump-finds',
      label: 'Finds',
      count: view.findings.length,
      targetBlockId: 'all-finds',
      selectRow: findingRowIds[0],
      foldId: 'all-finds',
    })
  }

  const header: ZoomedHeader | null = pageTitle ? { title: pageTitle, subtitle, canEscapeToSession, jumps } : null

  if (!showAsks && active.length === 0 && view.prs.length === 0 && view.findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', now)
    return { tabs: [], banners, header, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const blocks: Block[] = [...askBlocks]

  if (active.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'all-active',
      text: 'Active',
      count: active.length,
      mark: null,
      buttons: [],
      isLabel: true,
    })
    blocks.push(...tree(active))
  }

  if (!showAsks && active.length === 0 && view.canSayNothingNeeded) {
    blocks.push({
      kind: 'note',
      id: 'all-clear',
      text:
        view.counts.sessions > 0
          ? `Nothing waiting across ${view.counts.sessions} ${view.counts.sessions === 1 ? 'session' : 'sessions'}.`
          : 'Nothing waiting.',
      tone: 'muted',
      isHead: false,
      isAtEdge: true,
      isStrong: false,
      depth: 0,
    })
  }

  if (view.prs.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'all-prs',
      text: 'PRs',
      count: view.prs.length,
      mark: null,
      buttons: [
        button('all-prs-toggle', showPrs ? 'Hide' : 'Show', 'quiet', {
          is: 'view',
          change: { toggleFold: 'all-prs' },
        }),
      ],
      isLabel: true,
    })
    if (showPrs) {
      blocks.push(...section('prs').blocks)
    }
  }

  if (view.findings.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'all-finds',
      text: 'Finds',
      count: view.findings.length,
      mark: null,
      buttons: [
        button('all-finds-toggle', showFinds ? 'Hide' : 'Show', 'quiet', {
          is: 'view',
          change: { toggleFold: 'all-finds' },
        }),
      ],
      isLabel: true,
    })
    if (showFinds) blocks.push(...section('findings').blocks)
  }

  if (quiet.length > 0) {
    blocks.push({
      kind: 'heading',
      id: SCOPED_QUIET_FOLD_ID,
      text: 'Quiet',
      count: quiet.length,
      mark: null,
      buttons: [
        button('scoped-quiet-toggle', showQuiet ? 'Hide' : 'Show', 'quiet', {
          is: 'view',
          change: { toggleFold: SCOPED_QUIET_FOLD_ID },
        }),
      ],
      isLabel: true,
    })
    if (showQuiet) blocks.push(...tree(quiet))
  }

  return {
    tabs: [],
    banners,
    header,
    blocks,
    actions,
    replyTargets,
    selectedKey: effectiveSelected,
    resumeAll: asks?.resumeAll,
  }
}
