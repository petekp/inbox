import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import { sessionsPage, type ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import { API_ERROR_STOPS } from '../../core/view/scoped-resume'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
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

/**
 * The rows a card shows past its limit: one with an open reply, each an Undo opened again, and each whose last press
 * failed, so its error shows.
 */
function alwaysShownRows({
  view,
  typing,
  pressErrors = new Map(),
  broughtBack,
  lookup,
}: ListScreen): ReadonlySet<string> {
  const isFailed = (row: ScopedAskRow) =>
    rowFeedbackOf(scopedAskId(row), row.ask.id, lookup(row.sessionKey), pressErrors, undefined, row.ask.feedback)
      ?.tone === 'error'

  return new Set([...view.asks.filter(isFailed).map(scopedAskId), ...(broughtBack ?? []), ...(typing ? [typing] : [])])
}

/** What a list of several sessions' rows draws from. */
export type ListScreen = {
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
  /** Whether a coordinator's page has a row of its own on the tab, which the cursor is on until the person moves it. */
  hasOwnRow?: boolean
  collapsedRows?: ReadonlySet<string>
  optionsShown?: ReadonlySet<string>
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  /** The rows an Undo opened again since the list came on screen. */
  broughtBack?: ReadonlySet<string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
}

export function drawAllScreen(o: ListScreen): ScopedDrawResult {
  const { view, selectedKey, expandedFolds, clock, lookup } = o
  const followedKey = o.followedKey ?? null
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const optionsShown = o.optionsShown ?? new Set<string>()
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]

  const showPrs = expandedFolds.has('all-prs')
  const showFinds = expandedFolds.has('all-finds')
  const showQuiet = expandedFolds.has(SCOPED_QUIET_FOLD_ID)

  const page = sessionsPage(view, o.shownOrder ?? [], alwaysShownRows(o), o.isOpening)
  const { cards, quiet } = page

  const findings = showFinds ? [...view.findings, ...view.settled.findings] : view.findings
  const shownFindingIds = showFinds
    ? groupScopedFindings(findings, view.scope).flatMap(g => g.rows.filter(r => !r.settled).map(r => `scoped:${r.key}`))
    : []
  const firstRowId = firstCardRowId(cards) ?? shownFindingIds[0] ?? null
  const isShown = selectedKey !== null && [...cardStopIds(cards), ...shownFindingIds].includes(selectedKey)
  const effectiveSelected = isShown ? selectedKey : page.order.length > 0 ? firstRowId : null

  const ui = { selectedKey: effectiveSelected, followedKey, collapsedRows, optionsShown, typing, drafts, pressErrors }
  const section = (tab: 'findings' | 'prs') =>
    drawScopedScreen({
      ...ui,
      view: { ...view, findings },
      tab,
      clock,
      lookup,
      section: { actions, replyTargets },
      localResults: o.localResults,
    })
  const tree = (nodes: typeof quiet) =>
    drawScopedStatus(view, showQuiet, { ui, actions, lookup, clock, section: nodes })
  const resumeLine = resumeLineOf(view, o.resumeAll, clock)
  const hasCards = resumeLine !== null || cards.length > 0

  if (!hasCards && view.prs.length === 0 && findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const blocks: Block[] = [
    ...(resumeLine ? [resumeLine.block] : []),
    ...sessionsPageBlocks(cards, { ui, actions, replyTargets, lookup, clock }),
  ]

  if (!hasCards && view.canSayNothingNeeded) {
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

  if (findings.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'all-finds',
      text: 'Finds',
      count: view.findings.length || null,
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
    resumeAll: resumeLine?.resumeAll,
    page,
  }
}
