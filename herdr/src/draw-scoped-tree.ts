import type { SessionKey } from '../../core/domain/session-tree'
import type { ScopedAskRow, ScopedStatusNode } from '../../core/view/scoped-view'
import type { Block, Button, Mark, Tone, TreeStroke } from './blocks'
import { button } from './blocks'
import type { ScopedActionTarget } from './draw-scoped'
import type { CachedSession } from './herdr-provider'

const nodeMark = (node: ScopedStatusNode): Mark => {
  if (node.state === 'stopped' || node.state === 'unreachable') return { text: '!', tone: 'warning', isRunning: false }
  if (node.asks.length > 0 || node.state === 'waiting') return { text: '?', tone: 'needsYou', isRunning: false }
  if (node.state === 'running') return { text: '●', tone: 'working', isRunning: true }
  return { text: '○', tone: 'muted', isRunning: false }
}

const pastStrokes = (ancestors: readonly boolean[]): TreeStroke[] =>
  ancestors.flatMap((hasMore, depth) => (hasMore ? [{ depth, is: 'past' as const }] : []))

export function statusTreeBlocks(
  node: ScopedStatusNode,
  expandedStatusAsks: ReadonlySet<string>,
  actions: Map<string, ScopedActionTarget>,
  lookup: (k: SessionKey) => CachedSession | undefined,
  askDeps: {
    askMark: (ask: ScopedAskRow['ask']) => Mark
    askButtons: (
      row: ScopedAskRow,
      actions: Map<string, ScopedActionTarget>,
      entry: CachedSession | undefined,
      includeDismiss?: boolean,
    ) => Button[]
  },
  ancestorHasMore: readonly boolean[] = [],
  ownBranch: 'mid' | 'last' | null = null,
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
  const nodeTree: TreeStroke[] = [...pastStrokes(ancestorHasMore)]
  if (ownBranch !== null && node.depth > 0) nodeTree.push({ depth: node.depth - 1, is: ownBranch })
  if (hasBody) nodeTree.push({ depth: node.depth, is: 'down' })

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
      ? [toggleBtn, ...askDeps.askButtons(askRow, actions, lookup(askRow.sessionKey), false)]
      : [toggleBtn]
    const askUnder: { text: string; level: 'muted' | 'faint' }[] = []
    if (isOpen && askRow.ask.context) askUnder.push({ text: askRow.ask.context, level: 'muted' })
    if (isOpen && askRow.ask.recReason) askUnder.push({ text: `Recommended: ${askRow.ask.recReason}`, level: 'muted' })

    blocks.push({
      kind: 'status',
      id: `scoped-status-ask ${askRow.key}`,
      depth: node.depth + 1,
      mark: askDeps.askMark(askRow.ask),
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
        askDeps,
        childAncestors,
        isLastChild ? 'last' : 'mid',
      ),
    )
  }
  return blocks
}
