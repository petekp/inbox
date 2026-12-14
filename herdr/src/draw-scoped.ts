import { groupScopedAsks, groupScopedFindings, scopedSubLineage, type ScopedGroup } from '../../core/view/scoped-groups'
import { prNumberText, prPageOf } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { PrPress } from '../../core/view/pr-press'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { ROW_COPY, shortAgo } from '../../core/view/rows'
import { scopedAskId, scopedFindingButtons, scopedPrButtons } from '../../core/view/scoped-plan'
import { scopedRowOrigin, type ScopedAskRow, type ScopedFindingRow, type ScopedView } from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import { button, type Block, type Button } from './blocks'
import type { TabCell } from './draw'
import { askRowBlock, rowFeedbackOf, scopedFieldOf } from './draw-scoped-ask'
import { plannedButtons, rowPreconditions } from './draw-scoped-buttons'
import { degradedBanners, drawScopedStatus, emptyTabBlock } from './draw-scoped-tree'
import type { CachedSession } from './herdr-provider'
import type { HereEffect } from './run-here'
import type { LocalResult } from '../../types'
import {
  API_ERROR_STOPS,
  resumeAllHeading,
  resumeAllPress,
  showsResumeResult,
  type ResumeAllPress,
} from '../../core/view/scoped-resume'
import { RESUME_ALL_ID, type ResumeAllDraw } from './resume-all'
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

export type ZoomedJump = {
  id: string
  label: string
  count: number
  targetBlockId: string
  selectRow?: string
  foldId: string | null
}

export type ZoomedHeader = {
  title: string
  subtitle: string | null
  canEscapeToSession: boolean
  jumps: ZoomedJump[]
}

export type ScopedDrawResult = {
  tabs: TabCell[]
  header?: ZoomedHeader | null
  banners: BannerView[]
  blocks: Block[]
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  selectedKey: string | null
  /** The press Resume all sends if pressed now, and whether its last press's result drew. */
  resumeAll?: { offered: ResumeAllPress | null; isResultShown: boolean }
}

function scopedRowMeta(row: ScopedAskRow | ScopedFindingRow, group: ScopedGroup) {
  const path = scopedSubLineage(row, group)
  const origin = scopedRowOrigin(row.host, 'agent' in row ? row.agent : null)
  const source = path.length > 0 ? path.join(' · ') : origin
  const context = path.length > 0 ? [path.join(' › '), origin].filter(Boolean).join(' · ') : ''
  return { source, context }
}

function groupViewButtons(
  groupIdPrefix: string,
  group: { id: string; direct?: boolean; urgent?: boolean; sessionKey?: SessionKey },
  lookup: (key: SessionKey) => CachedSession | undefined,
  actions: Map<string, ScopedActionTarget>,
): Button[] {
  if (group.direct || group.urgent || !group.sessionKey) return []
  const entry = lookup(group.sessionKey)
  if (!entry?.terminal) return []
  const id = `${groupIdPrefix}-${group.id}`
  actions.set(id, { id, sessionKey: group.sessionKey, label: 'View', preconditions: [], focusTerminal: entry.terminal })
  return [button(id, 'View', 'quiet', { is: 'focusTerminal' })]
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
  showQuietStatus?: boolean
  pressErrors?: ReadonlyMap<string, string>
  localResults?: ReadonlyMap<string, LocalResult>
  section?: Pick<ScopedDrawResult, 'actions' | 'replyTargets'>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  now: number
  lookup: (key: SessionKey) => CachedSession | undefined
  resumeAll?: ResumeAllDraw
}): ScopedDrawResult {
  const { view, tab, selectedKey, now, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const showQuietStatus = o.showQuietStatus ?? false
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const rowUi = { selectedKey, collapsedRows, typing, drafts, pressErrors }
  const actions = o.section?.actions ?? new Map<string, ScopedActionTarget>()
  const replyTargets = o.section?.replyTargets ?? new Map<string, ScopedReplyTarget>()
  const registerAskReply = (row: ScopedAskRow) => {
    if (row.ask.kind !== 'question' && row.ask.kind !== 'task') return
    const blockId = scopedAskId(row)
    const entry = lookup(row.sessionKey)
    const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id]
    const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
    replyTargets.set(blockId, {
      blockId,
      sessionKey: row.sessionKey,
      rowId: row.ask.id,
      preconditions,
      label: ROW_COPY.send,
    })
  }
  const counts = { needsYou: view.counts.asks, findings: view.counts.findings, prs: view.counts.prs }
  const tabs: TabCell[] = shownTabs().map(t => ({
    id: t.id,
    label: t.label,
    symbol: t.symbol,
    badge: tabBadge(t.id, counts),
    isSelected: t.id === tab,
  }))
  const banners = [...degradedBanners(view), ...notTakingPressesBanners(view.status.nodes, lookup)]

  if (tab === 'overview') {
    for (const row of view.asks) registerAskReply(row)
    if (view.status.nodes.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const blocks = drawScopedStatus(view, showQuietStatus, { ui: rowUi, actions, lookup, now })
    const isSelectedDrawn = blocks.some(b => b.kind === 'row' && b.isSelected)
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: isSelectedDrawn ? selectedKey : null }
  }

  if (tab === 'needsYou') {
    const isResumeResultDue = showsResumeResult(o.resumeAll?.press ?? null, now)
    if (view.asks.length === 0 && !isResumeResultDue) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedAsks(view.asks, view.scope, isResumeResultDue)
    const rowIds = groups.flatMap(g => g.rows.map(scopedAskId))
    const effectiveSelected =
      o.section || (selectedKey && rowIds.includes(selectedKey)) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = []
    let resumeAll: ScopedDrawResult['resumeAll']
    for (const group of groups) {
      const heading =
        group.id === API_ERROR_STOPS.id && o.resumeAll
          ? resumeAllHeading(group.rows, o.resumeAll.press, o.resumeAll.look, now)
          : null
      const resume = heading?.button
      if (heading) {
        const offered = resume && !resume.isOut ? resumeAllPress(group.rows, resume.sessionKeys) : null
        resumeAll = { offered, isResultShown: heading.isResultShown }
      }
      blocks.push({
        kind: 'heading',
        id: `scoped-group-${group.id}`,
        text: group.title,
        count: group.rows.length > 0 ? group.rows.length : null,
        mark: group.urgent ? { text: '!', tone: 'needsYou', isRunning: false } : null,
        buttons: resume
          ? [{ ...button(RESUME_ALL_ID, resume.label, 'normal'), isOut: resume.isOut, labels: resume.labels }]
          : groupViewButtons('scoped-group-view', group, lookup, actions),
        ...(heading?.result ? { result: heading.result } : {}),
        isLabel: !group.urgent,
      })
      for (const row of group.rows) {
        registerAskReply(row)
        const { source, context } = scopedRowMeta(row, group)
        const contextText = [context, row.goal].filter(Boolean).join(' — ')
        blocks.push(
          askRowBlock(row, {
            ui: rowUi,
            isSelected: scopedAskId(row) === effectiveSelected,
            actions,
            entry: lookup(row.sessionKey),
            groupLinksSession: !!o.section && (group.direct || group.sessionKey === row.sessionKey),
            age: shortAgo(Math.max(0, now - row.ask.at)),
            source: source ?? undefined,
            context: contextText || null,
          }),
        )
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected, resumeAll }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, now)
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
        buttons: groupViewButtons('scoped-finding-view', group, lookup, actions),
        isLabel: true,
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
        const groupLinksSession = o.section && (group.direct || group.sessionKey === row.sessionKey)
        const findingButtons: Button[] =
          isOpen && !isTyping
            ? plannedButtons(scopedFindingButtons(row, Boolean(entry?.terminal) && !groupLinksSession), {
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
        const { source, context } = scopedRowMeta(row, group)

        const findingBody = isOpen
          ? [
              ...(context ? [{ part: 'context' as const, text: context, tone: 'muted' as const }] : []),
              ...(row.finding.detail ? [{ part: 'detail' as const, text: row.finding.detail, tone: null }] : []),
            ]
          : []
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
          age: shortAgo(Math.max(0, now - row.finding.at)),
          ...(source ? { source } : {}),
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
    const block = emptyTabBlock(view, tab, now)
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
