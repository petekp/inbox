import type { SessionKey } from '../domain/session-tree'
import { blockedAgentsOf, everyUnder, keepsShownOrder, type BlockedAgent, type ShownOrder } from './scoped-cards'
import { groupScopedAsks, NEEDS_YOU_NOW } from './scoped-groups'
import { scopedAskId } from './scoped-plan'
import { partitionStatusNodes, type ScopedStatusNode, type ScopedView } from './scoped-view'

export type AskGroup = ReturnType<typeof groupScopedAsks>[number]

/** All as a list: every ask under the coordinator or session that leads to it, then the active sessions, then the quiet ones. */
export type SessionsList = {
  /** What holds a session up comes first, then one group for each session at the top of All. */
  groups: AskGroup[]
  /** The helpers that wait in their own terminal, which end the "Needs you now" group. */
  blockedAgents: BlockedAgent[]
  active: ScopedStatusNode[]
  quiet: ScopedStatusNode[]
  /** The order to keep once a draw shows this list. */
  order: ShownOrder
}

const groupKey = (g: AskGroup): string => `group ${g.id}`

const urgentFirst = (groups: readonly AskGroup[]): AskGroup[] => [
  ...groups.filter(g => g.urgent),
  ...groups.filter(g => !g.urgent),
]

/** `groups` with a "Needs you now" group for agents that wait when no ask of its own makes one. */
function withNow(groups: readonly AskGroup[], hasAgents: boolean): AskGroup[] {
  const isMissing = hasAgents && !groups.some(g => g.id === NEEDS_YOU_NOW.id)

  return isMissing ? urgentFirst([...groups, { ...NEEDS_YOU_NOW, urgent: true, rows: [] }]) : [...groups]
}

/**
 * `order` is what the last draw showed. What shows keeps its place, as `keepsShownOrder` says, until `isOpening` says
 * the person comes to All again. What holds a session up leads all the same.
 */
export function sessionsList(
  view: ScopedView,
  order: ShownOrder,
  isOpening = false,
  showsResumeResult = false,
): SessionsList {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const inPlace = (nodes: readonly ScopedStatusNode[]): ScopedStatusNode[] =>
    inShownOrder(nodes, n => n.sessionKey).map(n => ({ ...n, children: inPlace(n.children) }))

  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const blockedAgents = inShownOrder(blockedAgentsOf(nodes, view.terminals), a => a.id)
  const grouped = groupScopedAsks([...view.asks, ...view.settled.asks], view.scope, showsResumeResult)
  const places = inShownOrder(withNow(grouped, blockedAgents.length > 0), groupKey)
  const groups = urgentFirst(places).map(g => ({ ...g, rows: inShownOrder(g.rows, scopedAskId) }))

  const settledIn = new Set<SessionKey>(view.settled.asks.map(r => r.sessionKey))
  const hasSettled = (node: ScopedStatusNode) => everyUnder(node).some(n => settledIn.has(n.sessionKey))
  const isFoldedAway = new Set(partitionStatusNodes(view.status.nodes).quiet.filter(n => !hasSettled(n)))
  const active = inPlace(view.status.nodes.filter(n => !isFoldedAway.has(n)))
  const quiet = inPlace([...isFoldedAway])

  return {
    groups,
    blockedAgents,
    active,
    quiet,
    order: orderWith([
      ...groups.flatMap(g => [groupKey(g), ...g.rows.map(scopedAskId)]),
      ...blockedAgents.map(a => a.id),
      ...[...active, ...quiet].flatMap(everyUnder).map(n => n.sessionKey),
    ]),
  }
}
