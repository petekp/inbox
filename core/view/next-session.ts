import {
  compareSummaryAsks,
  sessionDisplayName,
  type SessionKey,
  type SessionSummary,
  type SessionTree,
  type TreeNode,
} from '../domain/session-tree'
import { plural } from '../domain/text'

/** The tabs whose empty text can name another session. */
export type NextTab = 'needsYou' | 'findings'

/** The session an empty tab points to, with what waits there and since when, or null for findings and an unknown time. */
export type NextSession = { sessionKey: SessionKey; name: string; what: string; at: number | null }

export const NEXT_SESSION_HEADING: Record<NextTab, string> = {
  needsYou: 'Waiting in another session',
  findings: 'Finds in another session',
}

/** A stopped turn or an open dialog is named alone, since it holds the whole session up. */
function asksIn({ asks }: SessionSummary): { what: string; at: number } | null {
  const [oldest] = [...asks].sort((a, b) => a.at - b.at)
  if (oldest === undefined) return null
  const stop = asks.find(ask => ask.kind === 'stop')
  if (stop) return { what: 'Stopped', at: stop.at }
  const dialog = asks.find(ask => ask.kind === 'permission' || ask.kind === 'dialog')
  if (dialog) return { what: 'Waits in its terminal', at: dialog.at }
  const questions = asks.filter(ask => ask.kind === 'question').length
  const tasks = asks.length - questions
  if (tasks === 0) return { what: plural(questions, 'question', 'questions'), at: oldest.at }
  if (questions === 0) return { what: plural(tasks, 'task', 'tasks'), at: oldest.at }

  return { what: `${asks.length} asks`, at: oldest.at }
}

function findsIn({ findings }: SessionSummary): string | null {
  const issues = findings.filter(f => f.kind === 'issue').length
  if (issues > 0) return plural(issues, 'issue', 'issues')

  return findings.length > 0 ? plural(findings.length, 'opportunity', 'opportunities') : null
}

/** What `tab` holds in the session of `summary`, or null when nothing there waits. */
export function waitingIn(summary: SessionSummary, tab: NextTab): NextSession | null {
  const session = { sessionKey: summary.sessionKey, name: sessionDisplayName(summary.name) }
  if (tab === 'findings') {
    const what = findsIn(summary)
    return what === null ? null : { ...session, what, at: null }
  }
  const waiting = asksIn(summary)

  return waiting && { ...session, what: waiting.what, at: waiting.at > 0 ? waiting.at : null }
}

const withAllUnder = (node: TreeNode): SessionKey[] => [node.summary.sessionKey, ...node.children.flatMap(withAllUnder)]

/** The session that leads All's order of asks: the one whose ask waits longest. */
function longestWaiting(sessions: readonly SessionSummary[]): SessionSummary | null {
  const asks = sessions.flatMap(s => s.asks.map(ask => ({ sessionKey: s.sessionKey, ask, session: s })))

  return asks.sort((a, b) => compareSummaryAsks(a, b, 'desktop'))[0]?.session ?? null
}

/** A session with an open issue comes before one with only opportunities, then the one with the oldest finding of that kind. */
function firstToFix(sessions: readonly SessionSummary[]): SessionSummary | null {
  const finds = sessions.flatMap(s => s.findings.map(finding => ({ finding, session: s })))
  const [first] = finds.sort(
    (a, b) =>
      Number(b.finding.kind === 'issue') - Number(a.finding.kind === 'issue') ||
      a.finding.at - b.finding.at ||
      a.session.sessionKey.localeCompare(b.session.sessionKey),
  )

  return first?.session ?? null
}

/**
 * The one session the empty `tab` of session `pageKey` points to, or null when nothing waits in another. The page
 * already lists what waits in the sessions under its own.
 */
export function nextSession(
  { tree, isUnreadable }: { tree: SessionTree; isUnreadable: (key: SessionKey) => boolean },
  pageKey: SessionKey,
  tab: NextTab,
): NextSession | null {
  const page = tree.byKey.get(pageKey)
  const onPage = new Set(page ? withAllUnder(page) : [pageKey])
  const others = [...tree.byKey.values()]
    .map(node => node.summary)
    .filter(s => {
      const isAnswering = s.state !== 'ended' && s.state !== 'unreachable'
      return isAnswering && !onPage.has(s.sessionKey) && !isUnreadable(s.sessionKey)
    })
  const next = tab === 'needsYou' ? longestWaiting(others) : firstToFix(others)

  return next && waitingIn(next, tab)
}
