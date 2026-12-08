import { prName, prNumberText, prPageOf } from '../../core/domain/forge'
import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import { sessionDisplayName, type SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { openPrLabel, pressRowId, type PrPress } from '../../core/view/pr-press'
import { ROW_COPY, shortAgo } from '../../core/view/rows'
import {
  groupScopedAsks,
  groupScopedFindings,
  scopedRowOrigin,
  type ScopedAskRow,
  type ScopedView,
} from '../../core/view/scoped-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import type { Block, Button, Field } from './blocks'
import { button } from './blocks'
import type { TabCell } from './draw'
import {
  askButtons,
  askMark,
  degradedBanners,
  drawScopedStatus,
  emptyTabBlock,
  isRowPressOut,
} from './draw-scoped-tree'
import type { CachedSession } from './herdr-provider'
import type { RowLine } from './out'

export type ScopedActionTarget = {
  id: string
  sessionKey: SessionKey
  press?: RowPress | PrPress
  label: string
  preconditions: Precondition[]
  focusTerminal?: string
  openUrl?: string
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
  banners: BannerView[]
  blocks: Block[]
  actions: Map<string, ScopedActionTarget>
  replyTargets: Map<string, ScopedReplyTarget>
  selectedKey: string | null
}

function scopedFieldOf(rowId: string, isDiscard: boolean): Field {
  const leave = isDiscard ? ROW_COPY.discard : ROW_COPY.cancel
  return {
    rowId,
    buttons: inFieldOrder({
      submit: button(`${rowId} send`, ROW_COPY.send, FIELD_EMPHASIS.submit, { is: 'send', rowId }),
      leave: button(`${rowId} leave`, leave, FIELD_EMPHASIS.leave, { is: 'leave', rowId, isDiscard }),
    }),
  }
}

function rowFeedbackOf(
  blockId: string,
  rowId: string,
  entry: CachedSession | undefined,
  pressErrors: ReadonlyMap<string, string>,
): RowLine | null {
  const localErr = pressErrors.get(blockId)
  if (localErr) {
    return { text: localErr, tone: 'error', source: { is: 'notSent', reason: localErr, retry: null } }
  }
  const line = entry?.queue.lines[rowId]
  if (line) return line
  const activeOut = entry?.queue.outs.find(o => o.rowId === rowId && !o.shown)
  if (activeOut?.pending) {
    return { text: feedbackText(activeOut.pending, 'herdr'), tone: 'muted', source: activeOut.pending }
  }
  return null
}

function scopedRowMeta(
  lineage: readonly string[],
  sessionName: string,
  groupTitle: string,
  urgent: boolean,
  host: string,
  agent?: string | null,
): { metaParts: string[]; subLineage: string[]; origin: string | null } {
  const fullLineage = [...lineage, sessionName].map(n => sessionDisplayName(n))
  const subLineage = urgent || fullLineage[0] !== groupTitle ? fullLineage : fullLineage.slice(1)
  const origin = scopedRowOrigin(host, agent)
  const metaParts = [...subLineage, ...(origin && subLineage.length === 0 ? [origin] : [])]
  return { metaParts, subLineage, origin }
}

/**
 * Projects a platform-agnostic `ScopedView` into Herdr `Block[]`, `TabCell[]`, and `BannerView[]`
 * with globally unique IDs (`scoped:<sessionKey>/<rowId>`), inline Status asks, press feedback, and no child `StatusShownFile`.
 */
export function drawScopedScreen(o: {
  view: ScopedView
  tab: ShownTab
  selectedKey: string | null
  expandedStatusAsks: ReadonlySet<string>
  collapsedRows?: ReadonlySet<string>
  showQuietStatus?: boolean
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  now: number
  lookup: (key: SessionKey) => CachedSession | undefined
}): ScopedDrawResult {
  const { view, tab, selectedKey, expandedStatusAsks, now, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
  const showQuietStatus = o.showQuietStatus ?? false
  const pressErrors = o.pressErrors ?? new Map<string, string>()
  const typing = o.typing ?? null
  const drafts = o.drafts
  const actions = new Map<string, ScopedActionTarget>()
  const replyTargets = new Map<string, ScopedReplyTarget>()
  const registerAskReply = (row: ScopedAskRow) => {
    if (row.ask.kind !== 'question' && row.ask.kind !== 'task') return
    const blockId = `scoped:${row.key}`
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
  const banners = degradedBanners(view)

  if (tab === 'overview') {
    for (const row of view.asks) registerAskReply(row)
    if (view.status.nodes.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const blocks = drawScopedStatus(view, showQuietStatus, expandedStatusAsks, actions, lookup)
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: null }
  }

  if (tab === 'needsYou') {
    if (view.asks.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedAsks(view.asks, view.scope)
    const rowIds = groups.flatMap(g => g.rows.map(r => `scoped:${r.key}`))
    const effectiveSelected = selectedKey && rowIds.includes(selectedKey) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = []
    for (const group of groups) {
      blocks.push({
        kind: 'heading',
        id: `scoped-group-${group.id}`,
        text: group.title,
        count: group.rows.length,
        mark: group.urgent ? { text: '!', tone: 'needsYou', isRunning: false } : null,
        buttons: [],
        isLabel: !group.urgent,
      })
      for (const row of group.rows) {
        registerAskReply(row)
        const blockId = `scoped:${row.key}`
        const isSelected = blockId === effectiveSelected
        const isCollapsed = collapsedRows.has(blockId)
        const entry = lookup(row.sessionKey)
        const feedback = rowFeedbackOf(blockId, row.ask.id, entry, pressErrors)
        const isOpen = isSelected && !isCollapsed
        const isTyping = isOpen && typing === blockId
        const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0
        const buttons = isOpen && !isTyping ? askButtons(row, actions, entry, true) : []
        const { metaParts, subLineage, origin } = scopedRowMeta(
          row.lineage,
          row.sessionName,
          group.title,
          group.urgent,
          row.host,
          row.agent,
        )
        const contextText = [[subLineage.join(' › '), origin].filter(Boolean).join(' · '), row.goal]
          .filter(Boolean)
          .join(' — ')
        const bodyLines = isOpen
          ? [
              ...(contextText ? [{ part: 'context' as const, text: contextText, tone: 'muted' as const }] : []),
              ...(row.ask.context ? [{ part: 'detail' as const, text: row.ask.context, tone: null }] : []),
              ...(row.ask.recReason
                ? [{ part: 'note' as const, text: `Recommended: ${row.ask.recReason}`, tone: 'muted' as const }]
                : []),
            ]
          : []
        blocks.push({
          kind: 'row',
          id: blockId,
          depth: 0,
          mark: askMark(row.ask),
          title: row.ask.title,
          age: [...metaParts, shortAgo(Math.max(0, now - row.ask.at))].join(' · '),
          feedback,
          settled: null,
          isDim: false,
          isSelectable: true,
          isSelected,
          ...(isCollapsed ? { isCollapsed: true as const } : {}),
          body: bodyLines,
          buttons,
          field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
        })
      }
    }
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const groups = groupScopedFindings(view.findings, view.scope)
    const rowIds = groups.flatMap(g => g.rows.map(r => `scoped:${r.key}`))
    const effectiveSelected = selectedKey && rowIds.includes(selectedKey) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = []
    for (const group of groups) {
      blocks.push({
        kind: 'heading',
        id: `scoped-finding-group-${group.id}`,
        text: group.title,
        count: group.rows.length,
        mark: null,
        buttons: [],
        isLabel: true,
      })
      for (const row of group.rows) {
        const blockId = `scoped:${row.key}`
        const isSelected = blockId === effectiveSelected
        const isCollapsed = collapsedRows.has(blockId)
        const entry = lookup(row.sessionKey)
        const version = row.finding.rowVersion ?? entry?.view?.drawnVersions.rows[row.finding.id]
        const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.finding.id, version }] : []
        replyTargets.set(blockId, {
          blockId,
          sessionKey: row.sessionKey,
          rowId: row.finding.id,
          preconditions,
          label: ROW_COPY.send,
        })
        const isOut = isRowPressOut(row.finding.id, entry)
        const feedback = rowFeedbackOf(blockId, row.finding.id, entry, pressErrors)
        const isOpen = isSelected && !isCollapsed
        const isTyping = isOpen && typing === blockId
        const hasDraft = (drafts?.get(blockId)?.trim().length ?? 0) > 0
        const findingButtons: Button[] =
          isOpen && !isTyping
            ? [
                (() => {
                  const id = `${row.key} fix`
                  const press: RowPress = { action: 'address', id: row.finding.id }
                  actions.set(id, { id, sessionKey: row.sessionKey, press, label: ROW_COPY.send, preconditions })
                  return {
                    ...button(id, 'Fix', 'primary', { is: 'press', press, effects: [], kind: 'handoff' }, 'f'),
                    isOut,
                  }
                })(),
                {
                  ...button(
                    `${row.key} reply`,
                    'Reply',
                    'quiet',
                    { is: 'type', rowId: blockId, text: '', hint: `Reply to ${sessionDisplayName(row.sessionName)}…` },
                    't',
                  ),
                  isOut,
                },
                ...(entry?.terminal
                  ? [
                      (() => {
                        const id = `${row.key} session`
                        actions.set(id, {
                          id,
                          sessionKey: row.sessionKey,
                          label: 'Go to session',
                          preconditions: [],
                          focusTerminal: entry.terminal,
                        })
                        return button(id, 'Go to session', 'normal', { is: 'focusTerminal' }, 'g')
                      })(),
                    ]
                  : []),
                (() => {
                  const id = `${row.key} dismiss`
                  const press: RowPress = { action: 'dismiss', id: row.finding.id }
                  actions.set(id, { id, sessionKey: row.sessionKey, press, label: 'Dismiss', preconditions })
                  return {
                    ...button(id, 'Dismiss', 'quiet', { is: 'press', press, effects: [], kind: 'mark' }, 'd'),
                    isOut,
                  }
                })(),
              ]
            : []
        const { metaParts, subLineage, origin } = scopedRowMeta(
          row.lineage,
          row.sessionName,
          group.title,
          false,
          row.host,
        )
        const contextText = [subLineage.join(' › '), origin].filter(Boolean).join(' · ')
        const findingBody = isOpen
          ? [
              ...(contextText ? [{ part: 'context' as const, text: contextText, tone: 'muted' as const }] : []),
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
          age: [...metaParts, shortAgo(Math.max(0, now - row.finding.at))].join(' · '),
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
    const isOut = isRowPressOut(rowId, entry)
    const feedback = rowFeedbackOf(blockId, rowId, entry, pressErrors)
    const url = prPageOf(row.pr.url, row.pr.ref)
    const openLabel = openPrLabel(row.pr.ref)
    const prButtons: Button[] = []
    if (url) {
      const openId = `${row.key} open`
      actions.set(openId, {
        id: openId,
        sessionKey: row.owningSessionKey,
        label: openLabel,
        preconditions: [],
        openUrl: url,
      })
      prButtons.push(
        button(
          openId,
          openLabel,
          'primary',
          {
            is: 'press',
            press: { action: 'pr-open', ref: row.pr.ref },
            effects: [{ kind: 'open', name: prName(row.pr.ref, row.pr.number), target: url }],
            kind: 'local',
          },
          'o',
        ),
      )
    }
    const dismissId = `${row.key} pr-dismiss`
    const dismissPress: PrPress = { action: 'pr-dismiss', ref: row.pr.ref }
    actions.set(dismissId, {
      id: dismissId,
      sessionKey: row.owningSessionKey,
      press: dismissPress,
      label: 'Dismiss',
      preconditions: [],
    })
    prButtons.push({
      ...button(dismissId, 'Dismiss', 'quiet', { is: 'press', press: dismissPress, effects: [], kind: 'mark' }, 'd'),
      isOut,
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
  void pressRowId
  return { tabs, banners, blocks, actions, replyTargets, selectedKey: null }
}
