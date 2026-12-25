import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import { isCardAsk, sessionsPage, type CardFolds, type ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import type { ScopedView } from '../../core/view/scoped-view'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import type { Block } from './blocks'
import { button } from './blocks'
import { everyPageRowId, pageRowIds, sessionsPageBlocks, withBlockedAgents } from './draw-cards'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult, type ScopedReplyTarget } from './draw-scoped'
import { degradedBanners, emptyTabBlock, drawScopedStatus, onlyOfItsKind } from './draw-scoped-tree'
import { notTakingPressesBanners } from './draw-press-reading'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** What a list of several sessions' rows draws from. */
export type ListScreen = {
  view: ScopedView
  selectedKey: string | null
  /** The session on the terminal the look follows, whose rows offer no way to its terminal. */
  followedKey?: SessionKey | null
  localResults?: ReadonlyMap<string, LocalResult>
  resumeAll?: ResumeAllDraw
  expandedFolds: ReadonlySet<string>
  /** The cards the person folded or opened, and the order the last draw showed, which All's cards keep. */
  cardFolds?: CardFolds
  shownOrder?: ShownOrder
  isOpening?: boolean
  /** Whether a coordinator's page has a row of its own on the tab, which the cursor is on until the person moves it. */
  hasOwnRow?: boolean
  collapsedRows?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
}

export function drawAllScreen(o: ListScreen): ScopedDrawResult {
  const { view, selectedKey, expandedFolds, clock, lookup } = o
  const followedKey = o.followedKey ?? null
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]

  const showPrs = expandedFolds.has('all-prs')
  const showFinds = expandedFolds.has('all-finds')
  const showQuiet = expandedFolds.has(SCOPED_QUIET_FOLD_ID)

  const page = sessionsPage(view, o.cardFolds ?? new Map(), o.shownOrder ?? [], typing, o.isOpening)
  const { quiet } = page
  const hasSessions = page.sessions.length > 0
  /** The asks above every session, which no card lists. */
  const topAsks = view.asks.filter(ask => !isCardAsk(ask))

  const askRowIds =
    topAsks.length > 0 ? groupScopedAsks(topAsks, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`)) : []
  const findingRowIds =
    view.findings.length > 0
      ? groupScopedFindings(view.findings, view.scope).flatMap(g => g.rows.map(r => `scoped:${r.key}`))
      : []
  const selectable = (pageRows: string[]) => [...askRowIds, ...pageRows, ...(showFinds ? findingRowIds : [])]
  const selectableIds = selectable(pageRowIds(page))
  const everyRowId = selectable(everyPageRowId(page))
  const isPageKept = page.order.length > 0
  const firstKey = isPageKept ? (selectableIds[0] ?? null) : null
  const isShown = selectedKey !== null && selectableIds.includes(selectedKey)
  /** On All, a selected row whose card is folded stays selected, so it is open again when its card opens. */
  const isFoldedAway = !isShown && selectedKey !== null && everyRowId.includes(selectedKey)
  const effectiveSelected = isShown ? selectedKey : isFoldedAway ? null : firstKey

  const ui = { selectedKey: effectiveSelected, followedKey, collapsedRows, typing, drafts, pressErrors }
  const section = (tab: 'needsYou' | 'findings' | 'prs') =>
    drawScopedScreen({
      ...ui,
      view: tab === 'needsYou' ? { ...view, asks: topAsks } : view,
      tab,
      clock,
      lookup,
      section: { actions, replyTargets },
      resumeAll: o.resumeAll,
      localResults: o.localResults,
    })
  const tree = (nodes: typeof quiet) =>
    drawScopedStatus(view, showQuiet, { ui, actions, lookup, clock, section: nodes })
  const showAsks = topAsks.length > 0 || isResumeResultDue(o.resumeAll, clock)
  const asks = showAsks ? section('needsYou') : null
  const topBlocks = withBlockedAgents(asks?.blocks ?? [], page.blockedAgents)

  if (!showAsks && !hasSessions && view.prs.length === 0 && view.findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const blocks: Block[] = [...topBlocks]

  blocks.push(...sessionsPageBlocks(page, { ui, actions, replyTargets, lookup, clock }, blocks.length === 0))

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
    resumeAll: asks?.resumeAll,
    page,
    everyRowId,
  }
}
