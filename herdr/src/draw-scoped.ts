import { groupScopedAsks, groupScopedFindings, scopedRowSource } from '../../core/view/scoped-groups'
import { prNumberText, prPageOf } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { PageBanner } from './draw-scoped-tree'
import { ROW_COPY } from '../../core/view/rows'
import type { SessionsPage } from '../../core/view/scoped-cards'
import { scopedAskId, scopedFindingButtons, scopedPrButtons } from '../../core/view/scoped-plan'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import { button, type Block, type Button } from './blocks'
import type { TabCell } from './draw'
import { askRowBlock, rowFeedbackOf, scopedFieldOf } from './draw-scoped-ask'
import { plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import { degradedBanners, drawScopedStatus, emptyTabBlock, isRootOf, onlyOfItsKind } from './draw-scoped-tree'
import type { RowClock } from './row-clock'
import type { RowSession } from './row-inputs'
import type { HereEffect } from './run-here'
import type { LocalResult } from '../../types'
import { API_ERROR_STOPS, resumeAllPress, type ResumeAllPress } from '../../core/view/scoped-resume'
import { RESUME_ALL_ID, isResumeResultDue, resumeHeadingOf, type ResumeAllDraw } from './resume-all'
import { notTakingPressesBanners } from './draw-press-reading'

export type ScopedActionTarget = {
  id: string
  sessionKey: SessionKey
  press?: RowPress | PrPress
  label: string
  preconditions: Precondition[]
  focusTerminal?: string
  /** The opens a Local press runs on this computer, with `press` naming the press. */
  opens?: HereEffect[]
}

export type ScopedReplyTarget = {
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
  /** The cards of All. */
  page?: SessionsPage
  /** The press Resume all sends if pressed now, and whether its last press's result drew. */
  resumeAll?: { offered: ResumeAllPress | null; isResultShown: boolean }
}

/** Adds what a reply typed on `row` is sent with, for a question or a task. */
export function addReplyTarget(
  targets: Map<string, ScopedReplyTarget>,
  row: ScopedAskRow,
  entry: RowSession | undefined,
): void {
  if (row.ask.kind !== 'question' && row.ask.kind !== 'task') return
  const blockId = scopedAskId(row)
  const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id]
  const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
  targets.set(blockId, {
    blockId,
    sessionKey: row.sessionKey,
    rowId: row.ask.id,
    preconditions,
    label: ROW_COPY.send,
  })
}

/**
 * The heading of an ask group. That of the stopped turns has Resume all, and says what it would send now and whether the
 * result of its last press shows.
 */
export function askGroupHeading(
  group: ReturnType<typeof groupScopedAsks>[number],
  draw: ResumeAllDraw | undefined,
  clock: RowClock,
): { block: Extract<Block, { kind: 'heading' }>; resumeAll: ScopedDrawResult['resumeAll'] } {
  const heading = group.id === API_ERROR_STOPS.id && draw ? resumeHeadingOf(group.rows, draw, clock) : null
  const resume = heading?.button
  const offered = resume && !resume.isOut ? resumeAllPress(group.rows, resume.sessionKeys) : null

  return {
    block: {
      kind: 'heading',
      id: `scoped-group-${group.id}`,
      text: group.title,
      count: group.rows.length > 0 ? group.rows.length : null,
      mark: group.urgent ? { text: '!', tone: 'needsYou', isRunning: false } : null,
      buttons: resume
        ? [{ ...button(RESUME_ALL_ID, resume.label, 'normal'), isOut: resume.isOut, labels: resume.labels }]
        : [],
      ...(heading?.result ? { result: heading.result } : {}),
      isLabel: !group.urgent,
      isNameCut: true,
    },
    resumeAll: heading ? { offered, isResultShown: heading.isResultShown } : undefined,
  }
}

/**
 * Projects a platform-agnostic `ScopedView` into Herdr `Block[]`, `TabCell[]`, and `BannerView[]`
 * with globally unique IDs (`scoped:<sessionKey>/<rowId>`), inline Status asks, press feedback, and no child `StatusShownFile`.
 */
export function drawScopedScreen(o: {
  view: ScopedView
  tab: ShownTab
  selectedKey: string | null
  /** The session on the terminal the look follows, whose rows offer no way to its terminal. */
  followedKey?: SessionKey | null
  collapsedRows?: ReadonlySet<string>
  showQuietStatus?: boolean
  pressErrors?: ReadonlyMap<string, string>
  localResults?: ReadonlyMap<string, LocalResult>
  section?: Pick<ScopedDrawResult, 'actions' | 'replyTargets'>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  clock: RowClock
  lookup: (key: SessionKey) => RowSession | undefined
  resumeAll?: ResumeAllDraw
}): ScopedDrawResult {
  const { view, tab, selectedKey, clock, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const showQuietStatus = o.showQuietStatus ?? false
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const followedKey = o.followedKey ?? null
  const rowUi = { selectedKey, followedKey, collapsedRows, typing, drafts, pressErrors }
  const opensOf = (key: SessionKey) => (isRootOf(view.scope, key) ? {} : { opens: key })
  const actions = o.section?.actions ?? new Map<string, ScopedActionTarget>()
  const replyTargets = o.section?.replyTargets ?? new Map<string, ScopedReplyTarget>()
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
      o.section || (selectedKey && rowIds.includes(selectedKey)) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = []
    let resumeAll: ScopedDrawResult['resumeAll']
    for (const group of groups) {
      const heading = askGroupHeading(group, o.resumeAll, clock)
      resumeAll ??= heading.resumeAll
      blocks.push({ ...heading.block, ...(group.sessionKey ? opensOf(group.sessionKey) : {}) })
      for (const row of group.rows) {
        registerAskReply(row)
        const source = scopedRowSource(row, group)
        blocks.push(
          askRowBlock(row, {
            ui: rowUi,
            isSelected: scopedAskId(row) === effectiveSelected,
            actions,
            entry: lookup(row.sessionKey),
            ...opensOf(row.sessionKey),
            age: clock.ageOf(row.ask.at),
            ...(source ? { source } : {}),
            context: row.goal,
          }),
        )
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected, resumeAll }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, clock.now())
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedFindings(view.findings, view.scope)
    const rowIds = groups.flatMap(g => g.rows.map(r => `scoped:${r.key}`))
    const effectiveSelected =
      o.section || (selectedKey && rowIds.includes(selectedKey)) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = []
    for (const group of groups) {
      blocks.push({
        kind: 'heading',
        id: `scoped-finding-group-${group.id}`,
        text: group.title,
        count: group.rows.length,
        mark: null,
        buttons: [],
        ...(group.sessionKey ? opensOf(group.sessionKey) : {}),
        isLabel: true,
        isNameCut: true,
      })
      for (const row of group.rows) {
        const blockId = `scoped:${row.key}`
        const isSelected = blockId === effectiveSelected
        const isCollapsed = collapsedRows.has(blockId)
        const entry = lookup(row.sessionKey)
        const preconditions = rowPreconditions(row.finding.id, row.finding.rowVersion, entry)
        replyTargets.set(blockId, {
          blockId,
          sessionKey: row.sessionKey,
          rowId: row.finding.id,
          preconditions,
          label: ROW_COPY.send,
        })
        const feedback = rowFeedbackOf(blockId, row.finding.id, entry, pressErrors, undefined, row.finding.feedback)
        const isOpen = isSelected && !isCollapsed
        const isTyping = isOpen && typing === blockId
        const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0
        const canGoToTerminal = Boolean(entry?.terminal) && row.sessionKey !== followedKey
        const findingButtons: Button[] =
          isOpen && !isTyping
            ? plannedButtons(scopedFindingButtons(row, canGoToTerminal), {
                rowKey: row.key,
                blockId,
                rowId: row.finding.id,
                sessionKey: row.sessionKey,
                sessionName: row.sessionName,
                entry,
                preconditions,
                actions,
              })
            : []
        const source = scopedRowSource(row, group)

        const findingBody =
          isOpen && row.finding.detail ? [{ part: 'detail' as const, text: row.finding.detail, tone: null }] : []
        blocks.push({
          kind: 'row',
          id: blockId,
          depth: 0,
          mark: {
            text: row.finding.kind === 'issue' ? '!' : '✦',
            tone: row.finding.kind === 'issue' ? 'issue' : 'opportunity',
            isRunning: false,
          },
          title: row.finding.title,
          age: clock.ageOf(row.finding.at),
          ...(source ? { source } : {}),
          ...opensOf(row.sessionKey),
          feedback,
          settled: null,
          isDim: false,
          isSelectable: true,
          isSelected,
          ...(isCollapsed ? { isCollapsed: true as const } : {}),
          body: findingBody,
          buttons: findingButtons,
          field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
        })
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected }
  }

  // PRs tab
  if (view.prs.length === 0) {
    const block = emptyTabBlock(view, tab, clock.now())
    return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
  }
  const blocks: Block[] = view.prs.map((row): Block => {
    const blockId = `scoped:${row.key}`
    const rowId = `pr:${row.pr.ref}`
    const entry = lookup(row.owningSessionKey)
    const feedback = rowFeedbackOf(blockId, rowId, entry, pressErrors, o.localResults?.get(blockId))
    const url = prPageOf(row.pr.url, row.pr.ref)
    const prButtons = plannedButtons(scopedPrButtons(row, Boolean(url)), {
      rowKey: row.key,
      blockId,
      rowId,
      sessionKey: row.owningSessionKey,
      sessionName: row.owningSessionName,
      entry,
      preconditions: [],
      actions,
      ...(url ? { openUrl: url } : {}),
      prNumber: row.pr.number,
    })

    const owner = sessionDisplayName(row.owningSessionName)
    const unlisted = [
      ...(view.scope.kind === 'all' ? [owner] : []),
      ...(row.alsoMentionedNames.length > 0
        ? [`Also mentioned in ${row.alsoMentionedNames.map(n => sessionDisplayName(n)).join(', ')}`]
        : []),
    ]
    return {
      kind: 'pr',
      id: blockId,
      number: prNumberText(row.pr.ref, row.pr.number),
      title: row.pr.title,
      status: { text: row.pr.status, tone: row.pr.tone },
      unlisted,
      error: null,
      warning: null,
      buttons: prButtons,
      feedback,
    }
  })
  return { tabs, banners, blocks, actions, replyTargets, selectedKey: null }
}
