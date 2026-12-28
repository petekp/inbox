import type { ResumeAllDraw } from './resume-all'
import type { LocalResult } from '../../types'
import type { SessionKey } from '../../core/domain/session-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { groupScopedFindings } from '../../core/view/scoped-groups'
import type { ScopedStatusNode, ScopedView } from '../../core/view/scoped-view'
import { SCOPED_QUIET_FOLD_ID } from '../../core/view/scoped-status'
import { ALL_FORM } from './all-form'
import type { Block } from './blocks'
import { button } from './blocks'
import { cardsForm } from './draw-all-cards'
import { listForm } from './draw-all-list'
import { drawScopedScreen, type ScopedActionTarget, type ScopedDrawResult, type ScopedReplyTarget } from './draw-scoped'
import { degradedBanners, emptyTabBlock, drawScopedStatus, onlyOfItsKind } from './draw-scoped-tree'
import { notTakingPressesBanners } from './draw-press-reading'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'

/** What a list of several sessions' rows draws from. */
export type ListScreen = {
  view: ScopedView
  selectedKey: string | null
  /** The session on the terminal the look follows, whose card offers no way to its terminal. */
  followedKey?: SessionKey | null
  localResults?: ReadonlyMap<string, LocalResult>
  resumeAll?: ResumeAllDraw
  expandedFolds: ReadonlySet<string>
  /** The order the last draw showed, which this one keeps. */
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
  const localResults = o.localResults ?? new Map<string, LocalResult>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]

  const showPrs = expandedFolds.has('all-prs')
  const showFinds = expandedFolds.has('all-finds')
  const showQuiet = expandedFolds.has(SCOPED_QUIET_FOLD_ID)

  const form = (ALL_FORM.shown === 'cards' ? cardsForm : listForm)(o)
  const { stopIds, quiet } = form

  const findings = showFinds ? [...view.findings, ...view.settled.findings] : view.findings
  const shownFindingIds = showFinds
    ? groupScopedFindings(findings, view.scope).flatMap(g => g.rows.filter(r => !r.settled).map(r => `scoped:${r.key}`))
    : []
  const firstRowId = form.firstRowId ?? shownFindingIds[0] ?? null
  const isShown = selectedKey !== null && [...stopIds, ...shownFindingIds].includes(selectedKey)
  const effectiveSelected = isShown ? selectedKey : form.order.length > 0 ? firstRowId : null

  const selection = { selectedKey: effectiveSelected, followedKey, collapsedRows, optionsShown }
  const ui = { ...selection, typing, drafts, pressErrors, localResults }
  const section = (tab: 'findings' | 'prs') =>
    drawScopedScreen({
      ...ui,
      view: { ...view, findings },
      tab,
      clock,
      lookup,
      section: { actions, replyTargets },
    })
  const tree = (nodes: readonly ScopedStatusNode[]) =>
    drawScopedStatus(view, showQuiet, { ui, actions, lookup, clock, section: nodes })
  const drawn = form.draw({ ui, actions, replyTargets, lookup, clock })
  const isTopEmpty = drawn.blocks.length === 0

  if (isTopEmpty && view.prs.length === 0 && findings.length === 0 && quiet.length === 0) {
    const empty = emptyTabBlock(view, 'needsYou', clock.now())
    return { tabs: [], banners, actions, replyTargets, selectedKey: null, blocks: empty ? [empty] : [] }
  }

  const blocks: Block[] = [...drawn.blocks]

  if (isTopEmpty && view.canSayNothingNeeded) {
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
    resumeAll: drawn.resumeAll,
    order: form.order,
  }
}
