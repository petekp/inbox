import type { Precondition } from '../../core/domain/preconditions'
import type { RowPress } from '../../core/domain/presses'
import type { Scope, SessionKey } from '../../core/domain/session-tree'
import type { BannerView } from '../../core/view/banners'
import { emptyTab } from '../../core/view/empty-tab'
import { actionLabel } from '../../core/view/rows'
import {
  partitionStatusNodes,
  scopedNodeTitle,
  type ScopedAskRow,
  type ScopedStatusNode,
  type ScopedView,
} from '../../core/view/scoped-view'
import { emptySession } from '../../core/view/session-files'
import { sessionView, type SessionView } from '../../core/view/session-view'
import type { ShownTab } from '../../core/view/tabs'
import { NO_HOLDS } from '../../core/view/timing'
import type { Block, Button, Mark, Tone, TreeStroke } from './blocks'
import { button, emptyBlock } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import type { CachedSession } from './herdr-provider'

export function isRowPressOut(rowId: string, entry: CachedSession | undefined): boolean {
  return entry?.queue.outs.some(o => o.rowId === rowId && !o.shown) ?? false
}

export const askMark = (ask: ScopedAskRow['ask']): Mark => ({
  text: ask.kind === 'stop' || ask.kind === 'permission' ? '!' : ask.kind === 'task' ? '□' : '?',
  tone: ask.kind === 'stop' || ask.kind === 'permission' ? 'error' : ask.kind === 'task' ? 'tasks' : 'needsYou',
  isRunning: false,
})

export function askButtons(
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
          { action: 'answer', id: row.ask.id, option: opt },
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

const nodeMark = (node: ScopedStatusNode): Mark => {
  if (node.state === 'stopped' || node.state === 'unreachable') return { text: '!', tone: 'warning', isRunning: false }
  if (node.asks.length > 0 || node.state === 'waiting') return { text: '?', tone: 'needsYou', isRunning: false }
  if (node.state === 'running') return { text: '●', tone: 'working', isRunning: true }
  return { text: '○', tone: 'muted', isRunning: false }
}

const pastStrokes = (ancestors: readonly boolean[]): TreeStroke[] =>
  ancestors.flatMap((hasMore, depth) => (hasMore ? [{ depth, is: 'past' as const }] : []))

function statusTreeBlocks(
  node: ScopedStatusNode,
  expandedStatusAsks: ReadonlySet<string>,
  actions: Map<string, ScopedActionTarget>,
  lookup: (k: SessionKey) => CachedSession | undefined,
  ancestorHasMore: readonly boolean[] = [],
  ownBranch: 'mid' | 'last' | null = null,
  scope?: Scope,
): Block[] {
  const blocks: Block[] = []
  const under: { text: string; level: 'muted' | 'faint' }[] = []
  if (node.orphanedUnder) {
    under.push({ text: `Parent ${node.orphanedUnder.name} (${node.orphanedUnder.reason})`, level: 'muted' })
  }
  if (node.goal) under.push({ text: node.goal, level: 'muted' })
  else if (node.head?.title) under.push({ text: node.head.title, level: 'muted' })

  const hasBody = node.asks.length > 0 || node.delegates.length > 0 || node.children.length > 0
  const nodeTree: TreeStroke[] = [...pastStrokes(ancestorHasMore)]
  if (ownBranch !== null && node.depth > 0) nodeTree.push({ depth: node.depth - 1, is: ownBranch })
  if (hasBody) nodeTree.push({ depth: node.depth, is: 'down' })

  blocks.push({
    kind: 'status',
    id: `scoped-node ${node.sessionKey}`,
    depth: node.depth,
    mark: nodeMark(node),
    name: scopedNodeTitle(node, scope),
    isBold: node.role === 'coordinator' || node.depth === 0,
    nameLevel: node.state === 'ended' ? 'faint' : 'plain',
    stall: node.state === 'unreachable' ? { text: 'unreachable', tone: 'muted' } : null,
    under,
    buttons: [],
    ...(nodeTree.length > 0 ? { tree: nodeTree } : {}),
  })

  const childAncestors = ownBranch === null ? ancestorHasMore : [...ancestorHasMore, ownBranch === 'mid']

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
      tree: [...pastStrokes(childAncestors), { depth: node.depth, is: isLastBranch ? 'last' : 'mid' }],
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
      tree: [...pastStrokes(childAncestors), { depth: node.depth, is: isLast ? 'last' : 'mid' }],
    })
  }

  for (let i = 0; i < node.children.length; i++) {
    const child = node.children[i]!
    const isLastChild = i === node.children.length - 1
    blocks.push(
      ...statusTreeBlocks(
        child,
        expandedStatusAsks,
        actions,
        lookup,
        childAncestors,
        isLastChild ? 'last' : 'mid',
        scope,
      ),
    )
  }
  return blocks
}

export function degradedBanners(view: ScopedView): BannerView[] {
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

export function emptyTabBlock(view: ScopedView, tab: ShownTab, now: number): Block | null {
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

export function drawScopedStatus(
  view: ScopedView,
  showQuietStatus: boolean,
  expandedStatusAsks: ReadonlySet<string>,
  actions: Map<string, ScopedActionTarget>,
  lookup: (k: SessionKey) => CachedSession | undefined,
): Block[] {
  if (view.scope.kind === 'session') {
    return view.status.nodes.flatMap(n =>
      statusTreeBlocks(n, expandedStatusAsks, actions, lookup, [], null, view.scope),
    )
  }
  const { active, quiet } = partitionStatusNodes(view.status.nodes)
  if (active.length === 0 && quiet.length <= 1) {
    return view.status.nodes.flatMap(n =>
      statusTreeBlocks(n, expandedStatusAsks, actions, lookup, [], null, view.scope),
    )
  }
  const blocks = active.flatMap(n => statusTreeBlocks(n, expandedStatusAsks, actions, lookup, [], null, view.scope))
  if (quiet.length > 0) {
    blocks.push({
      kind: 'heading',
      id: 'scoped-quiet',
      text: 'Quiet',
      count: quiet.length,
      mark: null,
      buttons: [
        button('scoped-quiet-toggle', showQuietStatus ? 'Hide' : 'Show', 'quiet', {
          is: 'view',
          change: { toggleFold: 'scoped-quiet' },
        }),
      ],
      isLabel: true,
    })
    if (showQuietStatus) {
      blocks.push(...quiet.flatMap(n => statusTreeBlocks(n, expandedStatusAsks, actions, lookup, [], null, view.scope)))
    }
  }
  return blocks
}
