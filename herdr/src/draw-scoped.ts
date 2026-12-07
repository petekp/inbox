import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { feedbackText } from '../../core/view/feedback'
import { FIELD_EMPHASIS, inFieldOrder } from '../../core/view/field-buttons'
import { pressRowId, type PrPress } from '../../core/view/pr-press'
import { actionLabel, ROW_COPY, shortAgo } from '../../core/view/rows'
import type { ScopedAskRow, ScopedView } from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView, type SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Block, Button, Field, Mark } from './blocks'
import { button, emptyBlock } from './blocks'
import type { TabCell } from './draw'
import { statusTreeBlocks } from './draw-scoped-tree'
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

const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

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

function isRowPressOut(rowId: string, entry: CachedSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown) ?? false
}

function askButtons(
  row: ScopedAskRow,
  actions: Map<string, ScopedActionTarget>,
  entry: CachedSession | undefined,
  includeDismiss = true,
): Button[] {
  const version = row.ask.rowVersion ?? entry?.view?.drawnVersions.rows[row.ask.id]
  const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
  const isOut = isRowPressOut(row.ask.id, entry)
  const buttons: Button[] = []

  const register = (
    id: string,
    label: string,
    emphasis: Button['emphasis'],
    press: RowPress,
    hotkey?: string,
  ): Button => {
    actions.set(id, { id, sessionKey: row.sessionKey, press, label, preconditions })
    return {
      ...button(
        id,
        label,
        emphasis,
        { is: 'press', press, effects: [], kind: press.action === 'resume' ? 'handoff' : 'mark' },
        hotkey,
      ),
      isOut,
    }
  }

  const pushFocus = () => {
    if (!entry?.terminal) return
    const focusId = `${row.key} session`
    actions.set(focusId, {
      id: focusId,
      sessionKey: row.sessionKey,
      label: 'Go to session',
      preconditions: [],
      focusTerminal: entry.terminal,
    })
    buttons.push(button(focusId, 'Go to session', 'normal', { is: 'focusTerminal' }, 'g'))
  }

  if (row.ask.kind === 'stop') {
    if (row.ask.actions.includes('Resume')) {
      const resumeOut = isRowPressOut('session', entry)
      const id = `${row.key} resume`
      const press: RowPress = { action: 'resume', id: 'session' }
      actions.set(id, { id, sessionKey: row.sessionKey, press, label: 'Resume', preconditions })
      buttons.push({
        ...button(id, 'Resume', 'primary', { is: 'press', press, effects: [], kind: 'handoff' }, 'r'),
        isOut: resumeOut,
      })
    }
    pushFocus()
    return buttons
  }

  if (row.ask.kind === 'dialog' || row.ask.kind === 'permission') {
    pushFocus()
    return buttons
  }

  const orderedOptions =
    row.ask.rec && row.ask.options.includes(row.ask.rec)
      ? [row.ask.rec, ...row.ask.options.filter(o => o !== row.ask.rec)]
      : [...row.ask.options]

  if (orderedOptions.length > 0) {
    for (let i = 0; i < orderedOptions.length; i++) {
      const opt = orderedOptions[i]!
      const isPrimary = opt === row.ask.rec
      const label = actionLabel({ label: opt, isPrimary })
      const hotkey = i === 0 ? 'y' : i === 1 ? 'n' : String(i + 1)
      buttons.push(
        register(
          `${row.key} opt-${i}`,
          label,
          isPrimary ? 'primary' : 'normal',
          {
            action: 'answer',
            id: row.ask.id,
            option: opt,
          },
          hotkey,
        ),
      )
    }
  } else if (row.ask.kind === 'task') {
    buttons.push(register(`${row.key} done`, 'Done', 'primary', { action: 'done', id: row.ask.id }, 'y'))
  }

  const blockId = `scoped:${row.key}`
  const hasDirectAnswer = orderedOptions.length > 0 || row.ask.kind === 'task'
  buttons.push({
    ...button(
      `${row.key} reply`,
      'Reply',
      hasDirectAnswer ? 'quiet' : 'primary',
      { is: 'type', rowId: blockId, text: '', hint: `Reply to ${row.sessionName}…` },
      't',
    ),
    isOut,
  })

  pushFocus()

  if (includeDismiss) {
    buttons.push(register(`${row.key} dismiss`, 'Dismiss', 'quiet', { action: 'dismiss', id: row.ask.id }, 'd'))
  }

  return buttons
}

function degradedBanners(view: ScopedView): BannerView[] {
  if (view.degradedSources.length === 0) return []
  const hosts = view.degradedSources.map(d => d.host).join(', ')
  return [
    {
      kind: 'update-failed',
      tone: 'warning',
      lead: `Can't reach ${hosts}.`,
      body: 'Showing the last published state for unreachable sessions. Nothing else is marked clear until they answer.',
    },
  ]
}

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

function emptyTabBlock(view: ScopedView, tab: ShownTab, now: number): Block | null {
  const look: Parameters<typeof emptyTab>[1] =
    tab === 'overview'
      ? { tab: 'overview', isGoalFieldOpen: false }
      : tab === 'prs'
        ? { tab: 'prs', place: 'scope', drawn: view.prs.length, isFetchingPrs: false }
        : {
            tab,
            agent: 'Agents',
            drawn: tab === 'needsYou' ? view.asks.length : view.findings.length,
            hasBlocker: false,
          }
  const empty = emptyTab(emptyScopedSessionView(view, now), look)
  if (!empty) return null
  return emptyBlock(tab, empty)
}

function githubPrUrl(ref: string): string | null {
  const m = /^([\w.-]+\/[\w.-]+)#(\d+)$/.exec(ref)
  return m ? `https://github.com/${m[1]}/pull/${m[2]}` : null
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
  pressErrors?: ReadonlyMap<string, string>
  typing?: string | null
  drafts?: ReadonlyMap<string, string>
  now: number
  lookup: (key: SessionKey) => CachedSession | undefined
}): ScopedDrawResult {
  const { view, tab, selectedKey, expandedStatusAsks, now, lookup } = o
  const collapsedRows = o.collapsedRows ?? new Set<string>()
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
    const blocks = view.status.nodes.flatMap(n =>
      statusTreeBlocks(n, expandedStatusAsks, actions, lookup, { askMark, askButtons }),
    )
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: null }
  }

  if (tab === 'needsYou') {
    if (view.asks.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const rowIds = view.asks.map(r => `scoped:${r.key}`)
    const effectiveSelected = selectedKey && rowIds.includes(selectedKey) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = [
      {
        kind: 'heading',
        id: 'scoped-group-asks',
        text: 'Asks across scope',
        count: view.asks.length,
        mark: { text: '?', tone: 'needsYou', isRunning: false },
        buttons: [],
        isLabel: false,
      },
      ...view.asks.map((row): Block => {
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
        const bodyLines = isOpen
          ? [
              {
                part: 'context' as const,
                text: `${[...row.lineage, row.sessionName].join(' › ')} · ${row.host}${row.goal ? ` — ${row.goal}` : ''}`,
                tone: 'muted' as const,
              },
              ...(row.ask.context ? [{ part: 'detail' as const, text: row.ask.context, tone: null }] : []),
              ...(row.ask.recReason
                ? [{ part: 'note' as const, text: `Recommended: ${row.ask.recReason}`, tone: 'muted' as const }]
                : []),
            ]
          : []
        return {
          kind: 'row',
          id: blockId,
          depth: 0,
          mark: askMark(row.ask),
          title: row.ask.title,
          age: `${row.sessionName} · ${shortAgo(Math.max(0, now - row.ask.at))}`,
          feedback,
          settled: null,
          isDim: false,
          isSelectable: true,
          isSelected,
          ...(isCollapsed ? { isCollapsed: true as const } : {}),
          body: bodyLines,
          buttons,
          field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
        }
      }),
    ]
    return { tabs, banners, blocks, actions, replyTargets, selectedKey: effectiveSelected }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab, now)
      return { tabs, banners, actions, replyTargets, selectedKey: null, blocks: block ? [block] : [] }
    }
    const rowIds = view.findings.map(r => `scoped:${r.key}`)
    const effectiveSelected = selectedKey && rowIds.includes(selectedKey) ? selectedKey : (rowIds[0] ?? null)
    const blocks: Block[] = view.findings.map((row): Block => {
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
                  { is: 'type', rowId: blockId, text: '', hint: `Reply to ${row.sessionName}…` },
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
      const findingBody = isOpen
        ? [
            {
              part: 'context' as const,
              text: `${[...row.lineage, row.sessionName].join(' › ')} · ${row.host}`,
              tone: 'muted' as const,
            },
            ...(row.finding.detail ? [{ part: 'detail' as const, text: row.finding.detail, tone: null }] : []),
          ]
        : []
      return {
        kind: 'row',
        id: blockId,
        depth: 0,
        mark: {
          text: row.finding.kind === 'issue' ? '!' : '✦',
          tone: row.finding.kind === 'issue' ? 'issue' : 'opportunity',
          isRunning: false,
        },
        title: row.finding.title,
        age: `${row.sessionName} · ${row.host}`,
        feedback,
        settled: null,
        isDim: false,
        isSelectable: true,
        isSelected,
        ...(isCollapsed ? { isCollapsed: true as const } : {}),
        body: findingBody,
        buttons: findingButtons,
        field: isTyping ? scopedFieldOf(blockId, hasDraft) : null,
      }
    })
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
    const url = githubPrUrl(row.pr.ref)
    const prButtons: Button[] = []
    if (url) {
      const openId = `${row.key} open`
      actions.set(openId, {
        id: openId,
        sessionKey: row.owningSessionKey,
        label: 'Open PR',
        preconditions: [],
        openUrl: url,
      })
      prButtons.push(
        button(
          openId,
          'Open PR',
          'primary',
          {
            is: 'press',
            press: { action: 'pr-open', ref: row.pr.ref },
            effects: [{ kind: 'open', name: 'PR page', target: url }],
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

    const unlisted = row.alsoMentionedNames.length > 0 ? [`Also mentioned in ${row.alsoMentionedNames.join(', ')}`] : []
    return {
      kind: 'pr',
      id: blockId,
      number: `#${row.pr.number}`,
      title: `${row.pr.title} (${row.owningSessionName})`,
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
