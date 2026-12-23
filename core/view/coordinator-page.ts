import { hasLiveSession, sessionDisplayName, type SessionKey, type SessionTree } from '../domain/session-tree'
import type { Child } from '../../types'
import {
  blockedAgentsOf,
  everyUnder,
  isCardAsk,
  isCoordinator,
  keepsShownOrder,
  unreadNoteOf,
  type BlockedAgent,
  type ShownOrder,
  type UnreadNote,
} from './scoped-cards'
import { compareGroupedAsks, compareGroupedFindings } from './scoped-groups'
import { TASK_MARK } from './help'
import { scopedAskId } from './scoped-plan'
import { sessionMark } from './scoped-status'
import type {
  LiveTerminal,
  ScopedAskRow,
  ScopedFindingRow,
  ScopedPrRow,
  ScopedStatusNode,
  ScopedView,
} from './scoped-view'
import type { StatusPage } from './status-page'

/** Whether session `key` has a coordinator's page, by the rule `isCoordinator` gives All for its card. */
export function hasCoordinatorPage(tree: SessionTree, key: SessionKey): boolean {
  const node = tree.byKey.get(key)
  if (node === undefined) return false
  const isLabelled = node.summary.hasCoordinatorLabel === true && node.summary.state !== 'ended'

  return isLabelled || node.children.some(hasLiveSession)
}

/** The heading of the sessions at the end of a coordinator's Status. */
export const RUN_SESSIONS_TITLE = 'Sessions'

/** The mark of a session where only tasks wait. */
const TASKS_WAIT_MARK = { text: TASK_MARK.mark, tone: TASK_MARK.tone, isRunning: false } as const

/** A session a coordinator runs, as one line at the end of the coordinator's Status. */
export type RunSession = {
  sessionKey: SessionKey
  name: string
  /** What waits in the session or under it, else what the session does. */
  mark: ReturnType<typeof sessionMark> | typeof TASKS_WAIT_MARK
  /** Something waits on the person in the session or under it. */
  isWaiting: boolean
  /** It runs sessions of its own, so its line is marked as All marks a coordinator. */
  isCoordinator: boolean
  isEnded: boolean
  unread: UnreadNote | null
}

/** A helper that waits in its own terminal. `opens` is null when the page on screen is where it would lead. */
export type PageBlockedAgent = Omit<BlockedAgent, 'opens'> & { opens: SessionKey | null }

/**
 * What a coordinator's page adds to the coordinator's own Asks, Finds, PRs and Status: what the sessions under it hold,
 * at any depth, and the sessions it runs itself.
 */
export type CoordinatorPage = {
  /** The stopped turns and open dialogs, which lead Asks. */
  stops: ScopedAskRow[]
  /** The helpers that wait in their own terminal, after `stops`. */
  blockedAgents: PageBlockedAgent[]
  questions: ScopedAskRow[]
  tasks: ScopedAskRow[]
  issues: ScopedFindingRow[]
  opportunities: ScopedFindingRow[]
  /** Every PR of the group, with the coordinator's own, since the coordinator and a session it runs can share one. */
  prs: ScopedPrRow[]
  sessions: RunSession[]
  /** What waits in Asks, and how many findings are open, without the coordinator's own. */
  counts: { needsYou: number; findings: number }
  /** Sessions under the coordinator that are not read yet. */
  unreadSessions: number
  /** The order to keep once a draw shows this page. */
  order: ShownOrder
}

export const scopedFindingId = (row: ScopedFindingRow): string => `scoped:${row.key}`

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
 * last draw kept, empty at first. Once every session was read, what shows holds its order, so a new ask comes last.
 */
export function coordinatorPage(view: ScopedView, rootKey: SessionKey, order: ShownOrder): CoordinatorPage {
  const { isKept, inShownOrder } = keepsShownOrder(order, view)
  const roots = view.status.nodes
  const nodes = new Map(roots.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const isUnder = (row: { sessionKey: SessionKey }) => row.sessionKey !== rootKey
  const asks = view.asks.filter(isUnder).map(fromSession)
  const findings = view.findings.filter(isUnder).map(fromSession)
  const blocked = blockedAgentsOf(nodes, view.terminals, rootKey)
  const holders = new Set(blocked.map(a => a.opens))
  const listedAsks = inShownOrder(asks.filter(isCardAsk).sort(compareGroupedAsks), scopedAskId)
  const listedFindings = inShownOrder(findings.sort(compareGroupedFindings), scopedFindingId)
  const blockedAgents = inShownOrder(blocked, a => a.id).map(a => ({
    ...a,
    opens: a.opens === rootKey ? null : a.opens,
  }))

  const lines = roots.flatMap(runBy).map((node): RunSession => {
    const held = everyUnder(node)
    const heldAsks = held.flatMap(n => n.asks)
    const isHelperBlocked = held.some(n => holders.has(n.sessionKey))
    const isWaiting = isHelperBlocked || heldAsks.length > 0
    const areOnlyTasks = !isHelperBlocked && heldAsks.every(row => row.ask.kind === 'task')
    const own = sessionMark(node)
    const waitMark = areOnlyTasks ? TASKS_WAIT_MARK : sessionMark({ ...node, state: 'waiting' })
    return {
      sessionKey: node.sessionKey,
      name: sessionDisplayName(node.sessionName),
      mark: isWaiting && own.tone !== 'warning' ? waitMark : own,
      isWaiting,
      isCoordinator: isCoordinator(node),
      isEnded: node.state === 'ended',
      unread: unreadNoteOf(held, unreadable),
    }
  })
  const byNeed = (a: RunSession, b: RunSession) =>
    Number(a.isEnded) - Number(b.isEnded) ||
    Number(b.isWaiting) - Number(a.isWaiting) ||
    a.name.localeCompare(b.name) ||
    a.sessionKey.localeCompare(b.sessionKey)
  const sessions = inShownOrder(lines.sort(byNeed), s => s.sessionKey)
  const isRootUnread = roots.some(n => n.sessionKey === rootKey && n.isUnread && n.state !== 'ended')

  return {
    stops: asks.filter(row => !isCardAsk(row)),
    blockedAgents,
    questions: listedAsks.filter(row => row.ask.kind === 'question'),
    tasks: listedAsks.filter(row => row.ask.kind === 'task'),
    issues: listedFindings.filter(row => row.finding.kind === 'issue'),
    opportunities: listedFindings.filter(row => row.finding.kind !== 'issue'),
    prs: view.prs,
    sessions,
    counts: { needsYou: asks.length + blockedAgents.length, findings: findings.length },
    unreadSessions: view.unreadSessions - Number(isRootUnread),
    order: isKept
      ? [
          ...blockedAgents.map(a => a.id),
          ...listedAsks.map(scopedAskId),
          ...listedFindings.map(scopedFindingId),
          ...sessions.map(s => s.sessionKey),
        ]
      : order,
  }
}

/** The names of the sessions under coordinator `rootKey` that have the PR of `row`, the one that owns it first. */
export function prSessionNames(row: ScopedPrRow, rootKey: SessionKey): string[] {
  const owner = row.owningSessionKey === rootKey ? [] : [row.owningSessionName]
  const others = row.alsoMentionedNames.filter((_, i) => row.alsoMentionedIn[i] !== rootKey)

  return [...owner, ...others].map(name => sessionDisplayName(name))
}

/**
 * The session of each helper a Status lists, by the helper's id there. The Status names a helper by its terminal, on the
 * machine `host` of the session that started it.
 */
export function helperSessions(
  children: readonly Child[],
  host: string,
  terminals: readonly LiveTerminal[],
): ReadonlyMap<string, SessionKey> {
  return new Map(
    children.flatMap((child): [string, SessionKey][] => {
      const isHelper = child.kind === 'delegate' && child.endedAt === null
      const key = isHelper && terminals.find(t => t.host === host && t.ref === child.ref)?.sessionKey
      return key ? [[child.id, key]] : []
    }),
  )
}

/**
 * `page` without the rows of `helperIds` that sit under no piece of work, and without a heading they leave empty. The
 * list at the end of the coordinator's Status has those helpers' sessions.
 */
export function withoutLooseHelpers(page: StatusPage, helperIds: ReadonlySet<string>): StatusPage {
  const isLooseHelper = (row: StatusPage['rows'][number]) =>
    row.kind === 'child' && row.branch === null && helperIds.has(row.id)
  const kept = page.rows.filter(row => !isLooseHelper(row))
  if (kept.length === page.rows.length) return page

  return {
    ...page,
    rows: kept.filter((row, n) => {
      const next = kept[n + 1]
      const hasRows = next !== undefined && next.kind !== 'part'
      const saysWhatItIsFor = page.goal === null && row.kind === 'part' && row.description !== null
      return row.kind !== 'part' || hasRows || saysWhatItIsFor
    }),
  }
}
