import { statusSyncText } from '../../core/domain/status-freshness'
import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import { bannerOf } from '../../core/view/banners'
import { HOOKS_TRUST_TEXT, isHooksTrust } from '../../core/view/hooks-trust'
import { sessionsPage, type ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import { scopedAskId } from '../../core/view/scoped-plan'
import { partitionStatusNodes, type ScopedAskRow, type ScopedView } from '../../core/view/scoped-view'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import { footerError } from '../../core/view/view'
import type { Block } from './blocks'
import { button } from './blocks'
import { cardStopIds, firstCardRowId, sessionsPageBlocks } from './draw-cards'
import { rowFeedbackOf } from './draw-scoped-ask'
import {
  askGroupHeading,
  drawScopedScreen,
  type ScopedActionTarget,
  type ScopedDrawResult,
  type ScopedReplyTarget,
} from './draw-scoped'
import { degradedBanners, emptyTabBlock, drawScopedStatus, onlyOfItsKind } from './draw-scoped-tree'
import { notTakingPressesBanners } from './draw-press-reading'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/**
 * The line above All's cards that resumes every stopped turn at once, or null. The rows it counts are in their cards. A
 * single stop has Resume on its own row, so the line shows for two or more, and while its press is out or its result shows.
 */
function resumeLineOf(view: ScopedView, draw: ResumeAllDraw | undefined, clock: RowClock) {
  const isResultDue = isResumeResultDue(draw, clock)
  const group = groupScopedAsks(view.asks, view.scope, isResultDue).find(g => g.id === API_ERROR_STOPS.id)
  if (!group) return null
  const heading = askGroupHeading(group, draw, clock)
  const isPressOut = heading.block.buttons.some(b => b.isOut)

  return group.rows.length > 1 || isPressOut || isResultDue ? heading : null
}

/** The rows a card shows past its limit: one with an open reply, and each whose last press failed, so its error shows. */
function alwaysShownRows(
  view: ScopedView,
  typing: string | null,
  pressErrors: ReadonlyMap<string, string>,
  lookup: (key: SessionKey) => RowSession | undefined,
): ReadonlySet<string> {
  const isFailed = (row: ScopedAskRow) =>
    rowFeedbackOf(scopedAskId(row), row.ask.id, lookup(row.sessionKey), pressErrors, undefined, row.ask.feedback)
      ?.tone === 'error'

  return new Set([...view.asks.filter(isFailed).map(scopedAskId), ...(typing === null ? [] : [typing])])
}

export function drawAllScreen(o: {
  view: ScopedView
  selectedKey: string | null
  /** The session on the terminal the look follows, whose rows offer no way to its terminal. */
  followedKey?: SessionKey | null
  localResults?: ReadonlyMap<string, LocalResult>
  resumeAll?: ResumeAllDraw
  expandedFolds: ReadonlySet<string>
  /** The order the last draw showed, which All's cards keep. */
  shownOrder?: ShownOrder
  isOpening?: boolean
  collapsedRows?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
}): ScopedDrawResult {
  const { view, selectedKey, expandedFolds, clock, lookup } = o
  const followedKey = o.followedKey ?? null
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
    const page = sync ? { sync, syncText: clock.of(now => statusSyncText(sync, now)) } : null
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

  const page =
    view.scope.kind === 'all'
      ? sessionsPage(view, o.shownOrder ?? [], alwaysShownRows(view, typing, pressErrors, lookup), o.isOpening)
      : null
  const parted = partitionStatusNodes(view.status.nodes, view.scope)
  const active = page ? [] : parted.active
  const quiet = page ? page.quiet : parted.quiet
  const hasSessions = active.length > 0 || (page !== null && page.cards.length > 0)
  /** The asks above every session. On All, its cards list them. */
  const topAsks = page ? [] : view.asks
  const rootNode = fleetRootKey ? view.status.nodes.find(n => n.sessionKey === fleetRootKey) : undefined
  const rootSummary = fleetRootKey ? lookup(fleetRootKey)?.summary : undefined
  const goal = fleetRootKey
    ? (rootNode?.goal ?? rootNode?.head?.title ?? rootSummary?.goal ?? rootSummary?.head?.title ?? null)
    : null

  const askRowIds =
    topAsks.length > 0 ? groupScopedAsks(topAsks, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`)) : []
  const findingRowIds =
    view.findings.length > 0
      ? groupScopedFindings(view.findings, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`))
      : []
  const cardIds = page ? cardStopIds(page.cards) : []
  const shownFindingIds = showFinds ? findingRowIds : []
  const isPageKept = page === null || page.order.length > 0
  const firstRowId = askRowIds[0] ?? (page ? firstCardRowId(page.cards) : null) ?? shownFindingIds[0] ?? null
  const isShown = selectedKey !== null && [...askRowIds, ...cardIds, ...shownFindingIds].includes(selectedKey)
  const effectiveSelected = isShown ? selectedKey : isPageKept ? firstRowId : null

  const ui = { selectedKey: effectiveSelected, followedKey, collapsedRows, typing, drafts, pressErrors }
  const section = (tab: 'needsYou' | 'findings' | 'prs') =>
    drawScopedScreen({
      ...ui,
      view,
      tab,
      clock,
      lookup,
      section: { actions, replyTargets },
      resumeAll: o.resumeAll,
      localResults: o.localResults,
    })
  const tree = (nodes: typeof active) =>
    drawScopedStatus(view, showQuiet, { ui, actions, lookup, clock, section: nodes })
  const resumeLine = page ? resumeLineOf(view, o.resumeAll, clock) : null
  const showAsks = resumeLine !== null || topAsks.length > 0 || isResumeResultDue(o.resumeAll, clock)
  const asks = showAsks && !page ? section('needsYou') : null

  if (!showAsks && !hasSessions && view.prs.length === 0 && view.findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const goalBlock: Block[] = goal
    ? [
        {
          kind: 'note',
          id: 'group-goal',
          text: goal,
          tone: 'muted',
          isHead: false,
          isAtEdge: true,
          isStrong: false,
          depth: 0,
        },
      ]
    : []
  const blocks: Block[] = [...goalBlock, ...(resumeLine ? [resumeLine.block] : (asks?.blocks ?? []))]

  if (page) blocks.push(...sessionsPageBlocks(page.cards, { ui, actions, replyTargets, lookup, clock }))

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

  if (!showAsks && !hasSessions && view.canSayNothingNeeded) {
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
    blocks,
    actions,
    replyTargets,
    selectedKey: effectiveSelected,
    resumeAll: resumeLine?.resumeAll ?? asks?.resumeAll,
    ...(page ? { page } : {}),
  }
}
