import { groupScopedAsks, groupScopedFindings } from '../../core/view/scoped-groups'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { NamedBy } from '../../core/view/go-there'
import type { PageBanner } from './draw-scoped-tree'
import type { ShownOrder } from '../../core/view/scoped-cards'
import { firstWaiting } from '../../core/view/open-row'
import { scopedAskId } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import type { Block } from './blocks'
import type { TabCell } from './draw'
import type { CoordinatorRows } from './draw-coordinator'
import type { ProjectRows } from './draw-project-list'
import { addReplyTarget, askGroupBlocks } from './draw-ask-groups'
import { findingRowBlock, prRowBlock, type PageRows } from './draw-scoped-rows'
import { degradedBanners, drawScopedStatus, emptyTabBlock, onlyOfItsKind } from './draw-scoped-tree'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'
import type { NewRowsButton, StillPage } from './still-all'
import type { PressedRows } from '../../core/view/still-page'
import type { HereEffect } from './run-here'
import type { LocalResult, PressKind } from '../../types'
import type { ResumeAllPress } from '../../core/view/scoped-resume'
import { isResumeResultDue, type ResumeAllDraw } from './resume-all'
import { notTakingPressesBanners } from './draw-press-reading'
import type { PutAwayPress } from './put-away'
import { scopedWaits } from './scoped-waits'

export type ScopedActionTarget = {
  id: string
  sessionKey: SessionKey
  press?: RowPress | PrPress
  kind?: PressKind
  label: string
  preconditions: Precondition[]
  focusTerminal?: string
  /** The opens a Local press runs on this computer, with `press` naming the press. */
  opens?: HereEffect[]
  /** For Not now on a question an empty tab lists and its Undo, which send nothing. */
  putAway?: PutAwayPress
  /** For an Undo or Cancel, when its row closed. */
  closedAt?: number
  /** The words of the held reply this Cancel takes back, with the hint of the field they go back in. */
  heldReply?: { text: string; hint: string }
}

export type ScopedReplyTarget = {
  /** Whether its row closed elsewhere, so the words typed on it go nowhere. */
  isClosed?: boolean
  blockId: string
  sessionKey: SessionKey
  rowId: string
  preconditions: Precondition[]
  label: string
}

export type ScopedDrawResult = {
  tabs: TabCell[]
  banners: PageBanner[]
  blocks: Block[]
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  selectedKey: string | null
  /** All's order, for its next draw to keep. */
  order?: ShownOrder
  /** On a coordinator's page, what the sessions it runs add to the tab shown. `blocks` has the same blocks in one list. */
  under?: CoordinatorRows
  /** On a session's page, the list of the person's projects, which `blocks` ends with. */
  projects?: ProjectRows
  /** The press Resume all sends if pressed now, and whether its last press's result drew. */
  resumeAll?: { offered: ResumeAllPress | null; isResultShown: boolean }
  /** What All holds still from, and the person's presses after this draw. */
  still?: StillPage
  pressedRows?: PressedRows
  newRows?: NewRowsButton | null
  /** Whether All waits for the first read of its sessions, and shows only that. */
  isReading?: boolean
}

/**
 * Projects a platform-agnostic `ScopedView` into Herdr `Block[]`, `TabCell[]`, and `BannerView[]`
 * with globally unique IDs (`scoped:<sessionKey>/<rowId>`), inline Status asks, press feedback, and no child `StatusShownFile`.
 */
export function drawScopedScreen(o: {
  view: ScopedView
  tab: ShownTab
  selectedKey: string | null
  collapsedRows?: ReadonlySet<string>
  optionsShown?: ReadonlySet<string>
  showQuietStatus?: boolean
  pressErrors?: ReadonlyMap<string, string>
  localResults?: ReadonlyMap<string, LocalResult>
  section?: Pick<ScopedDrawResult, 'actions' | 'replyTargets'>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  namedBy?: NamedBy
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
  resumeAll?: ResumeAllDraw
  /** What Resume all continues, when the page draws one of those stops elsewhere. Else the group's own rows. */
  apiErrorStops?: readonly ScopedAskRow[]
}): ScopedDrawResult {
  const { view, tab, selectedKey, clock, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const optionsShown = o.optionsShown ?? new Set<string>()
  const showQuietStatus = o.showQuietStatus ?? false
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const localResults = o.localResults ?? new Map<string, LocalResult>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const rowUi = {
    selectedKey,
    collapsedRows,
    optionsShown,
    typing,
    drafts,
    pressErrors,
    localResults,
    namedBy: o.namedBy,
  }
  const actions = o.section?.actions ?? new Map<string, ScopedActionTarget>()
  const replyTargets = o.section?.replyTargets ?? new Map<string, ScopedReplyTarget>()
  const rows: PageRows = { ui: rowUi, actions, replyTargets, lookup, clock }
  const registerAskReply = (row: ScopedAskRow) => addReplyTarget(replyTargets, row, lookup(row.sessionKey))
  const counts = { needsYou: view.counts.asks, findings: view.counts.findings, prs: view.counts.prs }
  const tabs: TabCell[] = shownTabs().map(t => ({
    id: t.id,
    label: t.label,
    symbol: t.symbol,
    badge: tabBadge(t.id, counts),
    isSelected: t.id === tab,
  }))
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup).map(onlyOfItsKind)]

  if (tab === 'overview') {
    for (const row of view.asks) registerAskReply(row)
    if (view.status.nodes.length === 0) {
      const block = emptyTabBlock(view, tab, clock.now())
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const blocks = drawScopedStatus(view, showQuietStatus, { ui: rowUi, actions, lookup, clock })
    const isSelectedDrawn = blocks.some(b => b.kind === 'row' && b.isSelected)
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: isSelectedDrawn ? selectedKey : null }
  }

  if (tab === 'needsYou') {
    const isResultDue = isResumeResultDue(o.resumeAll, clock)
    if (view.asks.length === 0 && !isResultDue) {
      const block = emptyTabBlock(view, tab, clock.now())
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedAsks(view.asks, view.scope, isResultDue)
    const rowIds = groups.flatMap(g => g.rows.map(scopedAskId))
    const effectiveSelected =
      o.section || (selectedKey && rowIds.includes(selectedKey)) ? selectedKey : firstWaiting(scopedWaits(rowIds, o))
    const { apiErrorStops } = o
    const asks: PageRows = { ...rows, ui: { ...rowUi, selectedKey: effectiveSelected } }
    const drawn = askGroupBlocks(groups, asks, { resumeAll: o.resumeAll, apiErrorStops })
    return { tabs, banners, ...drawn, actions, replyTargets, selectedKey: effectiveSelected }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, clock.now())
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedFindings(view.findings, view.scope)
    const rowIds = groups.flatMap(g => g.rows.filter(r => !r.settled).map(r => `scoped:${r.key}`))
    const effectiveSelected =
      o.section || (selectedKey && rowIds.includes(selectedKey)) ? selectedKey : firstWaiting(scopedWaits(rowIds, o))
    const blocks: Block[] = []
    for (const group of groups) {
      blocks.push({
        kind: 'heading',
        id: `scoped-finding-group-${group.id}`,
        text: group.title,
        count: group.rows.filter(r => !r.settled).length || null,
        mark: null,
        buttons: [],
        ...(group.sessionKey ? { opens: group.sessionKey } : {}),
        isLabel: true,
        isNameCut: true,
      })
      for (const row of group.rows) {
        blocks.push(findingRowBlock(row, rows, `scoped:${row.key}` === effectiveSelected, group))
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected }
  }

  // PRs tab
  if (view.prs.length === 0) {
    const block = emptyTabBlock(view, tab, clock.now())
    return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
  }
  const blocks = view.prs.map(row =>
    prRowBlock(row, rows, [
      sessionDisplayName(row.owningSessionName),
      ...(row.alsoMentionedNames.length > 0
        ? [`Also mentioned in ${row.alsoMentionedNames.map(n => sessionDisplayName(n)).join(', ')}`]
        : []),
    ]),
  )
  return { tabs, banners, blocks, actions, replyTargets, selectedKey: null }
}
