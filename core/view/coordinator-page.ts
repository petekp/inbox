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
  unreadNoteOf,
  type BlockedAgent,
  type ShownOrder,
  type UnreadNote,
} from './scoped-cards'
import { compareGroupedAsks, compareGroupedFindings } from './scoped-groups'
import { scopedAskId, scopedAskMark, TERMINAL_WAIT_MARK } from './scoped-plan'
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
import type { StatusPage, StatusRow } from './status-page'
import { workFold } from './status-work-folds'

/** Whether session `key` has a coordinator's page, by the rule `isCoordinator` in `scoped-cards.ts` gives All for its card. */
export function hasCoordinatorPage(tree: SessionTree, key: SessionKey): boolean {
  const node = tree.byKey.get(key)
  if (node === undefined) return false
  const isLabelled = node.summary.hasCoordinatorLabel === true && node.summary.state !== 'ended'

  return isLabelled || node.children.some(hasLiveSession)
}

/** The heading of the sessions at the end of a coordinator's Status. */
export const RUN_SESSIONS_TITLE = 'Sessions'

type WaitMark = ReturnType<typeof scopedAskMark>

/** The mark Asks gives the first of what waits in a session or under it, in the order Asks lists them, or null. */
function waitMarkOf(asks: readonly ScopedAskRow[], isHelperBlocked: boolean): WaitMark | null {
  const leading = asks.find(row => row.ask.kind === 'stop') ?? asks.find(holdsUp)
  if (leading) return scopedAskMark(leading)
  if (isHelperBlocked) return TERMINAL_WAIT_MARK
  const listed = asks.find(row => row.ask.kind === 'question') ?? asks[0]

  return listed ? scopedAskMark(listed) : null
}

/** A session a coordinator runs, as one line at the end of the coordinator's Status, with the sessions it runs under it. */
export type RunSession = {
  sessionKey: SessionKey
  name: string
  /** What waits in the session or under it, else what the session does. */
  mark: ReturnType<typeof sessionMark> | WaitMark
  /** Something waits on the person in the session or under it. */
  isWaiting: boolean
  isEnded: boolean
  /** Why this session's own line may miss something. Those under it say so on theirs. */
  unread: UnreadNote | null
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
  /** The questions, tasks, issues and opportunities each keep the place of a row a press settled, for now. */
  questions: ScopedAskRow[]
  tasks: ScopedAskRow[]
  issues: ScopedFindingRow[]
  opportunities: ScopedFindingRow[]
  /** Every PR of the group, with the coordinator's own, since the coordinator and a session it runs can share one. */
  prs: ScopedPrRow[]
  sessions: RunSession[]
  /**
   * The open questions and tasks, and the open findings, without the coordinator's own. A stopped turn, an open dialog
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
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const isUnder = (row: { sessionKey: SessionKey }) => row.sessionKey !== rootKey
  const asks = view.asks.filter(isUnder).map(fromSession)
  const findings = view.findings.filter(isUnder).map(fromSession)
  const blocked = blockedAgentsOf(nodes, view.terminals, rootKey)
  const holders = new Set(blocked.map(a => a.opens))
  const waitingAsks = asks.filter(row => !holdsUp(row))
  const settledAsks = view.settled.asks.filter(isUnder).map(fromSession)
  const settledFindings = view.settled.findings.filter(isUnder).map(fromSession)
  const listedAsks = inShownOrder([...waitingAsks, ...settledAsks].sort(compareGroupedAsks), askPlace)
  const listedFindings = inShownOrder([...findings, ...settledFindings].sort(compareGroupedFindings), scopedFindingId)
  const blockedAgents = inShownOrder(blocked, a => a.id).map(a => ({
    ...a,
    opens: a.opens === rootKey ? null : a.opens,
  }))

  const byNeed = (a: RunSession, b: RunSession) =>
    Number(a.isEnded) - Number(b.isEnded) ||
    Number(b.isWaiting) - Number(a.isWaiting) ||
    a.name.localeCompare(b.name) ||
    a.sessionKey.localeCompare(b.sessionKey)
  const ordered = (lines: RunSession[]) => inShownOrder(lines.sort(byNeed), s => s.sessionKey)
  /** `above` names the sessions that lead down to this one, the coordinator's own first. */
  const lineOf = (node: ScopedStatusNode, above: readonly string[]): RunSession => {
    const name = sessionDisplayName(node.sessionName)
    const held = everyUnder(node)
    const isHelperBlocked = held.some(n => holders.has(n.sessionKey))
    const waitMark = waitMarkOf(
      held.flatMap(n => n.asks),
      isHelperBlocked,
    )
    const isReached = node.state !== 'unreachable'
    const isEnded = node.state === 'ended'
    return {
      sessionKey: node.sessionKey,
      name: nameUnderSession(name, above),
      mark: isReached && waitMark ? waitMark : sessionMark(node),
      isWaiting: waitMark !== null,
      isEnded,
      unread: unreadNoteOf([node], unreadable),
      under: isEnded ? [] : ordered(runBy(node).map(under => lineOf(under, [...above, name]))),
    }
  }
  const sessions = ordered(
    roots.flatMap(root => runBy(root).map(node => lineOf(node, [sessionDisplayName(root.sessionName)]))),
  )
  const isRootUnread = roots.some(n => n.sessionKey === rootKey && n.isUnread && n.state !== 'ended')

  return {
    stops: asks.filter(holdsUp),
    apiErrorStops: view.asks.filter(isApiErrorStop),
    blockedAgents,
    questions: listedAsks.filter(row => row.ask.kind === 'question'),
    tasks: listedAsks.filter(row => row.ask.kind === 'task'),
    issues: listedFindings.filter(row => row.finding.kind === 'issue'),
    opportunities: listedFindings.filter(row => row.finding.kind !== 'issue'),
    prs: view.prs,
    sessions,
    counts: { needsYou: waitingAsks.length, findings: findings.length },
    unreadSessions: view.unreadSessions - Number(isRootUnread),
    order: orderWith([
      ...blockedAgents.map(a => a.id),
      ...listedAsks.map(askPlace),
      ...listedFindings.map(scopedFindingId),
      ...sessions.flatMap(everyRunSession).map(s => s.sessionKey),
    ]),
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

/** The name of each helper's session, by the helper's id, as every page gives it. `sessions` is those of the page. */
export function helperNames(
  helpers: ReadonlyMap<string, SessionKey>,
  sessions: readonly RunSession[],
): ReadonlyMap<string, string> {
  const nameOf = new Map(sessions.flatMap(everyRunSession).map(s => [s.sessionKey, s.name]))

  return new Map([...helpers].flatMap(([id, key]) => [nameOf.get(key)].flatMap(name => (name ? [[id, name]] : []))))
}

/**
 * `page` without the rows of `helperIds` that sit under no piece of work, in a fold or not, and without a heading they
 * leave empty. The list at the end of the coordinator's Status has those helpers' sessions. While a goal is set, a
 * finished helper keeps its row when a piece of work had it, since the goal draws it apart from that work.
 */
export function withoutLooseHelpers(
  page: StatusPage,
  children: readonly Child[],
  helperIds: ReadonlySet<string>,
): StatusPage {
  const isFinishedForWork = (id: string) =>
    page.goal !== null && children.some(c => c.id === id && c.subjectId !== null && c.delegateState === 'finished')
  const isLooseHelper = (row: StatusRow) =>
    row.kind === 'child' && row.branch === null && helperIds.has(row.id) && !isFinishedForWork(row.id)
  const isAnyLoose = page.rows.some(
    row => isLooseHelper(row) || (row.kind === 'work-fold' && row.rows.some(isLooseHelper)),
  )
  if (!isAnyLoose) return page
  const kept = page.rows.flatMap(row => {
    if (row.kind !== 'work-fold') return isLooseHelper(row) ? [] : [row]
    return workFold(
      row.id,
      row.rows.filter(r => !isLooseHelper(r)),
    )
  })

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
