import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import type { PrPress } from '../../core/view/pr-press'
import type { ScopedAskRow, ScopedStatusNode, ScopedView } from '../../core/view/scoped-view'
import type { SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { shownTabs, tabBadge } from '../../core/view/tabs'
import { actionLabel, ROW_COPY, shortAgo } from '../../core/view/rows'
import type { Block, Button, Mark, Tone } from './blocks'
import { button, emptyBlock } from './blocks'
import type { TabCell } from './draw'
import type { CachedSession } from './herdr-provider'

export type ScopedActionTarget = {
  id: string
  sessionKey: SessionKey
  press: RowPress | PrPress
  label: string
  preconditions: Precondition[]
}

export type ScopedDrawResult = {
  tabs: TabCell[]
  banners: BannerView[]
  blocks: Block[]
  actions: Map<string, ScopedActionTarget>
}

const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

const nodeMark = (node: ScopedStatusNode): Mark => {
  if (node.state === 'stopped' || node.state === 'unreachable') return { text: '!', tone: 'warning', isRunning: false }
  if (node.asks.length > 0 || node.state === 'waiting') return { text: '?', tone: 'needsYou', isRunning: false }
  if (node.state === 'running') return { text: '●', tone: 'working', isRunning: true }
  return { text: '○', tone: 'muted', isRunning: false }
}

function askButtons(
  row: ScopedAskRow,
  actions: Map<string, ScopedActionTarget>,
  entry: CachedSession | undefined,
  includeDismiss = true,
): Button[] {
  const version = entry?.view?.drawnVersions.rows[row.ask.id]
  const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.ask.id, version }] : []
  const buttons: Button[] = []

  const register = (id: string, label: string, emphasis: Button['emphasis'], press: RowPress): Button => {
    actions.set(id, { id, sessionKey: row.sessionKey, press, label, preconditions })
    return {
      ...button(id, label, emphasis, { is: 'press', press, effects: [], kind: 'mark' }),
      isOut: false,
    }
  }

  if (row.ask.kind === 'stop') {
    if (row.ask.actions.includes('Resume')) {
      buttons.push(register(`${row.key} resume`, 'Resume', 'primary', { action: 'resume', id: 'session' }))
    }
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
      buttons.push(
        register(`${row.key} opt-${i}`, label, isPrimary ? 'primary' : 'normal', {
          action: 'answer',
          id: row.ask.id,
          option: opt,
        }),
      )
    }
  } else if (row.ask.kind === 'task') {
    buttons.push(register(`${row.key} done`, 'Done', 'primary', { action: 'done', id: row.ask.id }))
  }

  if (includeDismiss && row.ask.kind !== 'dialog' && row.ask.kind !== 'permission') {
    buttons.push(register(`${row.key} dismiss`, 'Dismiss', 'quiet', { action: 'dismiss', id: row.ask.id }))
  }

  return buttons
}

function statusTreeBlocks(
  node: ScopedStatusNode,
  expandedStatusAsks: ReadonlySet<string>,
  actions: Map<string, ScopedActionTarget>,
  lookup: (k: SessionKey) => CachedSession | undefined,
): Block[] {
  const blocks: Block[] = []
  const under: { text: string; level: 'muted' | 'faint' }[] = []
  const origin = `${node.agent} · ${node.host}`
  if (node.orphanedUnder) {
    under.push({ text: `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`, level: 'muted' })
  }
  if (node.goal) under.push({ text: `Goal: ${node.goal}`, level: 'muted' })
  else if (node.head?.title) under.push({ text: node.head.title, level: 'muted' })

  const hasBody = node.asks.length > 0 || node.delegates.length > 0 || node.children.length > 0
  blocks.push({
    kind: 'status',
    id: `scoped-node ${node.sessionKey}`,
    depth: node.depth,
    mark: nodeMark(node),
    name: `${node.sessionName} (${origin})`,
    isBold: node.role === 'coordinator' || node.depth === 0,
    nameLevel: node.state === 'ended' ? 'faint' : 'plain',
    stall: node.state === 'unreachable' ? { text: 'unreachable', tone: 'muted' } : null,
    under,
    buttons: [],
    ...(hasBody ? { tree: [{ depth: node.depth, is: 'down' as const }] } : {}),
  })

  for (let i = 0; i < node.asks.length; i++) {
    const askRow = node.asks[i]!
    const isLastBranch = i === node.asks.length - 1 && node.delegates.length === 0 && node.children.length === 0
    const isOpen = expandedStatusAsks.has(askRow.key)
    const toggleId = `status-ask-toggle:${askRow.key}`
    const toggleBtn = button(toggleId, isOpen ? 'Hide' : 'Answer', 'quiet', {
      is: 'view',
      change: { showAsk: askRow.key },
    })
    const inlineButtons = isOpen
      ? [toggleBtn, ...askButtons(askRow, actions, lookup(askRow.sessionKey), false)]
      : [toggleBtn]
    const askUnder: { text: string; level: 'muted' | 'faint' }[] = []
    if (isOpen && askRow.ask.context) askUnder.push({ text: askRow.ask.context, level: 'muted' })
    if (isOpen && askRow.ask.recReason) askUnder.push({ text: `Recommended: ${askRow.ask.recReason}`, level: 'muted' })

    blocks.push({
      kind: 'status',
      id: `scoped-status-ask ${askRow.key}`,
      depth: node.depth + 1,
      mark: askMark(askRow.ask),
      name: askRow.ask.title,
      isBold: false,
      nameLevel: 'plain',
      nameTone: askRow.ask.kind === 'task' ? 'tasks' : 'needsYou',
      stall: null,
      under: askUnder,
      buttons: inlineButtons,
      tree: [{ depth: node.depth, is: isLastBranch ? 'last' : 'mid' }],
    })
  }

  for (let i = 0; i < node.delegates.length; i++) {
    const d = node.delegates[i]!
    const isLast = i === node.delegates.length - 1 && node.children.length === 0
    const tone: Tone = d.status === 'blocked' ? 'needsYou' : d.status === 'working' ? 'working' : 'done'
    blocks.push({
      kind: 'status',
      id: `scoped-del ${node.sessionKey} ${d.name} ${i}`,
      depth: node.depth + 1,
      mark: {
        text: d.status === 'working' ? '●' : d.status === 'blocked' ? '!' : '✓',
        tone,
        isRunning: d.status === 'working',
      },
      name: d.name,
      isBold: false,
      nameLevel: 'muted',
      stall: null,
      under: d.summary ? [{ text: d.summary, level: 'muted' }] : [],
      buttons: [],
      tree: [{ depth: node.depth, is: isLast ? 'last' : 'mid' }],
    })
  }

  for (const child of node.children) {
    blocks.push(...statusTreeBlocks(child, expandedStatusAsks, actions, lookup))
  }
  return blocks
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

function emptyScopedSessionView(view: ScopedView): SessionView {
  return {
    sync: {
      ledger: view.degradedSources.length > 0 ? { is: 'unavailable' } : { is: 'current' },
    },
    statusPage: {
      isEmpty: view.status.nodes.length === 0,
      suggestedGoal: null,
    },
    prs: {
      gh: { isMissing: false, isSignedOut: false, failed: null },
      refresh: null,
    },
  } as unknown as SessionView
}

function emptyTabBlock(view: ScopedView, tab: ShownTab): Block | null {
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
  const empty = emptyTab(emptyScopedSessionView(view), look)
  return empty ? emptyBlock(tab, empty) : null
}

/**
 * Projects a platform-agnostic `ScopedView` into Herdr `Block[]`, `TabCell[]`, and `BannerView[]`
 * with globally unique IDs (`scoped:<sessionKey>/<rowId>`), inline Status asks, and no child `StatusShownFile`.
 */
export function drawScopedScreen(o: {
  view: ScopedView
  tab: ShownTab
  selectedKey: string | null
  expandedStatusAsks: ReadonlySet<string>
  now: number
  lookup: (key: SessionKey) => CachedSession | undefined
}): ScopedDrawResult {
  const { view, tab, selectedKey, expandedStatusAsks, now, lookup } = o
  const actions = new Map<string, ScopedActionTarget>()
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
    if (view.status.nodes.length === 0) {
      const block = emptyTabBlock(view, tab)
      return { tabs, banners, actions, blocks: block ? [block] : [] }
    }
    const blocks = view.status.nodes.flatMap(n => statusTreeBlocks(n, expandedStatusAsks, actions, lookup))
    return { tabs, banners, blocks, actions }
  }

  if (tab === 'needsYou') {
    if (view.asks.length === 0) {
      const block = emptyTabBlock(view, tab)
      return { tabs, banners, actions, blocks: block ? [block] : [] }
    }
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
        const blockId = `scoped:${row.key}`
        const isSelected = selectedKey === blockId || (selectedKey === null && row.key === view.asks[0]?.key)
        const entry = lookup(row.sessionKey)
        const buttons = isSelected ? askButtons(row, actions, entry, true) : []
        const bodyLines = isSelected
          ? [
              {
                part: 'context' as const,
                text: `${row.sessionName} · ${row.host}${row.goal ? ` — ${row.goal}` : ''}`,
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
          feedback: null,
          settled: null,
          isDim: false,
          isSelectable: true,
          isSelected,
          body: bodyLines,
          buttons,
          field: null,
        }
      }),
    ]
    return { tabs, banners, blocks, actions }
  }

  if (tab === 'findings') {
    if (view.findings.length === 0) {
      const block = emptyTabBlock(view, tab)
      return { tabs, banners, actions, blocks: block ? [block] : [] }
    }
    const blocks: Block[] = view.findings.map((row): Block => {
      const blockId = `scoped:${row.key}`
      const isSelected = selectedKey === blockId || (selectedKey === null && row.key === view.findings[0]?.key)
      const entry = lookup(row.sessionKey)
      const version = entry?.view?.drawnVersions.rows[row.finding.id]
      const preconditions: Precondition[] = version ? [{ kind: 'row-version', row: row.finding.id, version }] : []
      const buttons: Button[] = isSelected
        ? [
            (() => {
              const id = `${row.key} fix`
              const press: RowPress = { action: 'address', id: row.finding.id }
              actions.set(id, { id, sessionKey: row.sessionKey, press, label: ROW_COPY.send, preconditions })
              return button(id, 'Fix', 'primary', { is: 'press', press, effects: [], kind: 'handoff' })
            })(),
            (() => {
              const id = `${row.key} dismiss`
              const press: RowPress = { action: 'dismiss', id: row.finding.id }
              actions.set(id, { id, sessionKey: row.sessionKey, press, label: 'Dismiss', preconditions })
              return button(id, 'Dismiss', 'quiet', { is: 'press', press, effects: [], kind: 'mark' })
            })(),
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
        feedback: null,
        settled: null,
        isDim: false,
        isSelectable: true,
        isSelected,
        body: isSelected && row.finding.detail ? [{ part: 'detail', text: row.finding.detail, tone: null }] : [],
        buttons,
        field: null,
      }
    })
    return { tabs, banners, blocks, actions }
  }

  // PRs tab
  if (view.prs.length === 0) {
    const block = emptyTabBlock(view, tab)
    return { tabs, banners, actions, blocks: block ? [block] : [] }
  }
  const blocks: Block[] = view.prs.map((row): Block => {
    const blockId = `scoped:${row.key}`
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
      buttons: [],
      feedback: null,
    }
  })
  return { tabs, banners, blocks, actions }
}
