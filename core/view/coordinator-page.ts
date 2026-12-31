import {
  hasLiveSession,
  nameUnderSession,
  sessionDisplayName,
  type SessionKey,
  type SessionTree,
} from '../domain/session-tree'
import type { Child } from '../../types'
import {
  blockedAgentsOf,
  everyUnder,
  holdsUp,
  keepsShownOrder,
  type BlockedAgent,
  type ShownOrder,
} from './scoped-cards'
import { compareGroupedAsks, compareGroupedFindings, isStopping } from './scoped-groups'
import { scopedAskId } from './scoped-plan'
import { isApiErrorStop } from './scoped-resume'
import { sessionMark } from './scoped-status'
import type {
  LiveTerminal,
  ScopedAskRow,
  ScopedFindingRow,
  ScopedPrRow,
  ScopedStatusNode,
  ScopedView,
} from './scoped-view'

/** Whether session `key` has a coordinator's page, by the rule `isCoordinator` in `scoped-cards.ts` gives All. */
export function hasCoordinatorPage(tree: SessionTree, key: SessionKey): boolean {
  const node = tree.byKey.get(key)
  if (node === undefined) return false
  const isLabelled = node.summary.hasCoordinatorLabel === true && node.summary.state !== 'ended'

  return isLabelled || node.children.some(hasLiveSession)
}

/** A session a coordinator runs, with the sessions it runs under it. */
export type RunSession = {
  sessionKey: SessionKey
  name: string
  /** Its agent works, and nothing in it waits on the person. */
  isRunning: boolean
  isEnded: boolean
  under: RunSession[]
}

/** A session a coordinator runs and every one under it. */
export const everyRunSession = (s: RunSession): RunSession[] => [s, ...s.under.flatMap(everyRunSession)]

/** A helper that waits in its own terminal. `opens` is null when the page on screen is where it would lead. */
export type PageBlockedAgent = Omit<BlockedAgent, 'opens'> & { opens: SessionKey | null }

/**
 * What a coordinator's page adds to the coordinator's own Asks, Finds, PRs and Status: what the sessions under it hold,
 * at any depth, and the sessions it runs itself.
 */
export type CoordinatorPage = {
  /** The stopped turns and open dialogs, which lead Asks. */
  stops: ScopedAskRow[]
  /** What one Resume all press continues: the turns an API error stopped, the coordinator's own with them. */
  apiErrorStops: ScopedAskRow[]
  /** The helpers that wait in their own terminal, after `stops`. */
  blockedAgents: PageBlockedAgent[]
  /** The questions, tasks, pull requests, issues and opportunities each keep the place of a row a press settled, for now. */
  questions: ScopedAskRow[]
  /**
   * The ids of the first of `questions`, which come before the coordinator's own that stop nothing: those that had
   * stopped their agent as the person came to the page.
   */
  leads: ReadonlySet<string>
  /** The coordinator's own questions, by the item's id, that it had stopped for as the person came to the page. */
  ownLeads: ReadonlySet<string>
  /** Whether `leads` or `ownLeads` had any as the person came to the page, also once each is answered. */
  hasStopping: boolean
  tasks: ScopedAskRow[]
  /** The rows of the pull requests that need the person. */
  prAsks: ScopedAskRow[]
  issues: ScopedFindingRow[]
  opportunities: ScopedFindingRow[]
  /** Every PR of the group, with the coordinator's own, since the coordinator and a session it runs can share one. */
  prs: ScopedPrRow[]
  /** The sessions it runs, by name. */
  sessions: RunSession[]
  /**
   * The open questions, tasks and pull requests, and the open findings, without the coordinator's own. A stopped turn, an open dialog
   * and a blocked helper count in no tab, as on any session's page.
   */
  counts: { needsYou: number; findings: number }
  /** Sessions under the coordinator that are not read yet. */
  unreadSessions: number
  /** The order to keep once a draw shows this page. */
  order: ShownOrder
}

export const scopedFindingId = (row: ScopedFindingRow): string => `scoped:${row.key}`

/** An ask's place in the kept order, by kind, since questions and tasks are separate lists. */
const askPlace = (row: ScopedAskRow): string => `${row.ask.kind} ${scopedAskId(row)}`

const leadPlace = (rowId: string): string => `leads ${rowId}`

const OWN_LEAD_PLACE = 'leads own '

/** Always in the kept order, so the order of a page with nothing under the coordinator yet is not taken for no order. */
const VISIT_PLACE = 'visit'

/** Whether question `rowId` was among the page's `leads` when `order` was shown. It then leads while the person stays. */
export const isLeadIn = (order: ShownOrder, rowId: string): boolean => order.some(p => p.id === leadPlace(rowId))

/** The sessions `node` runs. The ones an ended session left behind follow it, so the page still lists them. */
const runBy = (node: ScopedStatusNode): ScopedStatusNode[] =>
  node.children.flatMap(child => [child, ...(child.state === 'ended' ? runBy(child) : [])])

/** `row` with its session as all that says where it came from: neither what runs that session nor its agent. */
const fromSession = <T extends ScopedAskRow | ScopedFindingRow>(row: T): T => ({
  ...row,
  shownAgent: null,
  lineage: [],
  lineageKeys: [],
})

/**
 * What the page of coordinator `rootKey` adds to its own tabs. `view` is the coordinator's group, and `order` what the
 * last draw kept, empty at first. Once every session was read, what shows holds its order, as `keepsShownOrder`
 * says. `isOpening` says the person comes to the page with this draw, which sorts it afresh.
 */
export function coordinatorPage(
  view: ScopedView,
  rootKey: SessionKey,
  order: ShownOrder,
  isOpening = false,
): CoordinatorPage {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const roots = view.status.nodes
  const nodes = new Map(roots.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const isUnder = (row: { sessionKey: SessionKey }) => row.sessionKey !== rootKey
  const asks = view.asks.filter(isUnder).map(fromSession)
  const findings = view.findings.filter(isUnder).map(fromSession)
  const blocked = blockedAgentsOf(nodes, view.terminals, rootKey)
  const holders = new Set(blocked.map(a => a.opens))
  const waitingAsks = asks.filter(row => !holdsUp(row))
  const settledAsks = view.settled.asks.filter(isUnder).map(fromSession)
  const settledFindings = view.settled.findings.filter(isUnder).map(fromSession)
  const listedAsks = inShownOrder([...waitingAsks, ...settledAsks].sort(compareGroupedAsks), askPlace)
  const isSortedAfresh = isOpening || order.length === 0
  const isLead = (row: ScopedAskRow) => (isSortedAfresh ? isStopping(row) : isLeadIn(order, scopedAskId(row)))
  const leads = new Set(listedAsks.filter(isLead).map(scopedAskId))
  const ownAsks = [...view.asks, ...view.settled.asks].filter(row => !isUnder(row))
  const ownLeads = new Set(
    isSortedAfresh
      ? ownAsks.filter(isStopping).map(row => row.ask.id)
      : order.flatMap(p => (p.id.startsWith(OWN_LEAD_PLACE) ? [p.id.slice(OWN_LEAD_PLACE.length)] : [])),
  )
  const hadStopping = order.some(p => p.id.startsWith(leadPlace('')))
  const hasStopping = isSortedAfresh ? leads.size + ownLeads.size > 0 : hadStopping
  const listedFindings = inShownOrder([...findings, ...settledFindings].sort(compareGroupedFindings), scopedFindingId)
  const blockedAgents = inShownOrder(blocked, a => a.id).map(a => ({
    ...a,
    opens: a.opens === rootKey ? null : a.opens,
  }))

  const byName = (a: RunSession, b: RunSession) =>
    a.name.localeCompare(b.name) || a.sessionKey.localeCompare(b.sessionKey)
  /** `above` names the sessions that lead down to this one, the coordinator's own first. */
  const runSessionOf = (node: ScopedStatusNode, above: readonly string[]): RunSession => {
    const name = sessionDisplayName(node.sessionName)
    const isEnded = node.state === 'ended'
    return {
      sessionKey: node.sessionKey,
      name: nameUnderSession(name, above),
      isRunning: sessionMark(node).isRunning && !holders.has(node.sessionKey),
      isEnded,
      under: isEnded ? [] : runBy(node).map(under => runSessionOf(under, [...above, name])),
    }
  }
  const sessions = roots
    .flatMap(root => runBy(root).map(node => runSessionOf(node, [sessionDisplayName(root.sessionName)])))
    .sort(byName)
  const isRootUnread = roots.some(n => n.sessionKey === rootKey && n.isUnread && n.state !== 'ended')

  return {
    stops: asks.filter(holdsUp),
    apiErrorStops: view.asks.filter(isApiErrorStop),
    blockedAgents,
    questions: listedAsks.filter(row => row.ask.kind === 'question'),
    leads,
    ownLeads,
    hasStopping,
    tasks: listedAsks.filter(row => row.ask.kind === 'task'),
    prAsks: listedAsks.filter(row => row.ask.kind === 'pr'),
    issues: listedFindings.filter(row => row.finding.kind === 'issue'),
    opportunities: listedFindings.filter(row => row.finding.kind !== 'issue'),
    prs: view.prs,
    sessions,
    counts: { needsYou: waitingAsks.length, findings: findings.length },
    unreadSessions: view.unreadSessions - Number(isRootUnread),
    order: orderWith([
      VISIT_PLACE,
      ...blockedAgents.map(a => a.id),
      ...listedAsks.map(askPlace),
      ...[...leads].map(leadPlace),
      ...[...ownLeads].map(id => OWN_LEAD_PLACE + id),
      ...listedFindings.map(scopedFindingId),
    ]),
  }
}

/** The names of the sessions under coordinator `rootKey` that have the PR of `row`, the one that owns it first. */
export function prSessionNames(row: ScopedPrRow, rootKey: SessionKey): string[] {
  const owner = row.owningSessionKey === rootKey ? [] : [row.owningSessionName]
  const others = row.alsoMentionedNames.filter((_, i) => row.alsoMentionedIn[i] !== rootKey)

  return [...owner, ...others].map(name => sessionDisplayName(name))
}

/** The session of the terminal that a Status on machine `host` calls `ref`, or null when no session is known there. */
const sessionOfHelper = (ref: string, host: string, terminals: readonly LiveTerminal[]): SessionKey | null =>
  terminals.find(t => t.host === host && t.ref === ref)?.sessionKey ?? null

/**
 * The session of each helper a Status lists, by the helper's id there, also of one that finished its turn. The Status
 * names a helper by its terminal, on the machine `host` of the session that started it.
 */
export function helperSessions(
  children: readonly Child[],
  host: string,
  terminals: readonly LiveTerminal[],
): ReadonlyMap<string, SessionKey> {
  return new Map(
    children.flatMap((child): [string, SessionKey][] => {
      const key = child.kind === 'delegate' && sessionOfHelper(child.ref, host, terminals)
      return key ? [[child.id, key]] : []
    }),
  )
}

/** The name of each helper's session, by the helper's id, as every page gives it. `sessions` is those of the page. */
export function helperNames(
  helpers: ReadonlyMap<string, SessionKey>,
  sessions: readonly RunSession[],
): ReadonlyMap<string, string> {
  const nameOf = new Map(sessions.flatMap(everyRunSession).map(s => [s.sessionKey, s.name]))

  return new Map([...helpers].flatMap(([id, key]) => [nameOf.get(key)].flatMap(name => (name ? [[id, name]] : []))))
}
