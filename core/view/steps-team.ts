import type { Child, SessionStatus } from '../../types'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'
import { everyRunSession, helperNames, helperSessions } from './coordinator-page'
import type { CoordinatorPage, PageBlockedAgent, RunSession } from './coordinator-page'
import { holdsUp } from './scoped-cards'
import { scopedAskId, scopedAskMark } from './scoped-plan'
import type { LiveTerminal, ScopedAskRow } from './scoped-view'
import type { StatusAskRow } from './status-page-parts'

/**
 * Something that waits on the person in a session a coordinator runs. `ask` names its row on the coordinator's Asks
 * tab, and `from` the session it is in. A stopped session has its name as `text` and why it stopped as `from`.
 */
export type TeamNeed = Pick<StatusAskRow, 'mark' | 'tone' | 'text' | 'ask'> & {
  from: string | null
  /** The helper in the coordinator's Status whose work it is about, or null. */
  childId: string | null
  /** Whether its session can do nothing until the person acts, as at a stopped turn or an open dialog. */
  isHolding: boolean
  /** Whether it comes before the coordinator's own questions that stop nothing, as `leads` of its page says. */
  leads: boolean
}

/** What the sessions a coordinator runs add to its Status. */
export type StepsTeam = {
  /** The name of each helper's session, by the helper's id in the Status. */
  names: ReadonlyMap<string, string>
  needs: readonly TeamNeed[]
  /** The coordinator's own questions that come first, as `ownLeads` of its page says. */
  ownLeads: ReadonlySet<string>
  /** As `hasStopping` of its page. */
  hasStopping: boolean
  /** The sessions that work now and are no helper in the Status. */
  running: readonly { id: string; name: string }[]
  /** Whether the coordinator runs a session, or its look could not read them all, so work may go on that no row shows. */
  mayRunSessions: boolean
}

type WithRef = { ref?: string | null }

/**
 * The helper that leads to each session under the one that started `helpers`, by the session's key: its own, or the one
 * that leads to the session it is under. `sessions` are those right under it, on machine `host`, and `underOf` gives the
 * next. When sessions at both depths have a helper's name, it is the one right under it, since the other was started by
 * a helper.
 */
export function helperBySession<H extends WithRef, S extends { sessionKey: SessionKey }>(
  helpers: readonly H[],
  host: string,
  terminals: readonly LiveTerminal[],
  sessions: readonly S[],
  underOf: (s: S) => readonly S[],
): ReadonlyMap<SessionKey, H> {
  const refsOf = (s: S) => terminals.filter(t => t.host === host && t.sessionKey === s.sessionKey).map(t => t.ref)
  const refsRightUnder = new Set(sessions.flatMap(refsOf))
  const pairsOf = (s: S, above: H | undefined, isRightUnder: boolean): [SessionKey, H][] => {
    const refs = refsOf(s).filter(ref => isRightUnder || !refsRightUnder.has(ref))
    const helper = helpers.find(h => h.ref && refs.includes(h.ref)) ?? above
    const own: [SessionKey, H][] = helper ? [[s.sessionKey, helper]] : []
    return [...own, ...underOf(s).flatMap(u => pairsOf(u, helper, false))]
  }

  return new Map(sessions.flatMap(s => pairsOf(s, undefined, true)))
}

/**
 * The helper whose work a waiting agent is about: itself, when the page's session started it (`isOwn`), or the one that
 * leads to its session. `running` are the helpers of the page's session that have not finished.
 */
export function helperOfAgent<H extends WithRef>(
  { ref, opens }: Pick<PageBlockedAgent, 'ref' | 'opens'>,
  isOwn: boolean,
  running: readonly H[],
  bySession: ReadonlyMap<SessionKey, H>,
): H | undefined {
  const own = isOwn && ref !== null ? running.find(h => h.ref === ref) : undefined

  return own ?? (opens === null ? undefined : bySession.get(opens))
}

/** When a helper began the work its Status links it to, and when its last run ended, or null while it runs. */
type WorkTimes = { since: number; endedAt: number | null }

const workTimesOf = (c: Child): WorkTimes => ({
  since: Math.max(c.startedAt, c.movedAt ?? -Infinity),
  endedAt: c.endedAt,
})

/**
 * Whether `row`, from the session of a helper or one it runs, is about the helper's work of `times`. A row from
 * before that work, or from after its last run, is about something the Status does not know.
 */
export function isAboutWork({ since, endedAt }: WorkTimes, row: ScopedAskRow): boolean {
  const isHeldUpNow = holdsUp(row) && endedAt === null
  const isWithinRun = row.ask.at >= since && (endedAt === null || row.ask.at <= endedAt)

  return isHeldUpNow || isWithinRun
}

export function teamOf(
  page: CoordinatorPage,
  children: readonly Child[],
  host: string,
  terminals: readonly LiveTerminal[],
  isMissingSome: boolean,
): StepsTeam {
  const { sessions } = page
  const helpers = helperSessions(children, host, terminals)
  const delegates = children.filter(c => c.kind === 'delegate')
  const helperOf = helperBySession(delegates, host, terminals, sessions, s => s.under)
  const all = sessions.flatMap(everyRunSession)
  const nameOf = new Map(all.map(s => [s.sessionKey, s.name]))
  const helperFor = (row: ScopedAskRow) => {
    const helper = helperOf.get(row.sessionKey)
    return helper && isAboutWork(workTimesOf(helper), row) ? helper.id : null
  }
  const askNeed = (row: ScopedAskRow): TeamNeed => {
    const { mark, tone, kind } = {
      mark: scopedAskMark(row).text,
      tone: row.ask.kind === 'task' ? ('tasks' as const) : ('needsYou' as const),
      kind: row.ask.kind === 'question' || row.ask.kind === 'task' ? row.ask.kind : ('other' as const),
    }
    const name = nameOf.get(row.sessionKey) ?? sessionDisplayName(row.sessionName)
    const isStop = row.ask.kind === 'stop'

    return {
      mark,
      tone,
      text: isStop ? name : row.ask.title,
      ask: { id: scopedAskId(row), kind },
      from: isStop ? row.ask.title : name,
      childId: helperFor(row),
      isHolding: holdsUp(row),
      leads: page.leads.has(scopedAskId(row)),
    }
  }
  const agentNeed = (a: PageBlockedAgent): TeamNeed => {
    const running = children.filter(c => c.endedAt === null)
    return {
      mark: a.mark.text,
      tone: a.mark.tone,
      text: a.title,
      ask: { id: a.id, kind: 'other' },
      from: a.startedBy?.name ?? null,
      childId: helperOfAgent(a, a.startedBy === null, running, helperOf)?.id ?? null,
      isHolding: true,
      leads: false,
    }
  }
  const isOpen = (row: ScopedAskRow) => !row.settled
  const runningHelpers = children.filter(c => c.endedAt === null).map(c => helpers.get(c.id))
  const helperKeys = new Set(runningHelpers)
  const isWorking = (s: RunSession) => everyRunSession(s).some(x => x.isRunning)

  return {
    names: helperNames(helpers, sessions),
    needs: [
      ...page.stops.map(askNeed),
      ...page.blockedAgents.map(agentNeed),
      ...[...page.questions, ...page.tasks].filter(isOpen).map(askNeed),
    ],
    ownLeads: page.ownLeads,
    hasStopping: page.hasStopping,
    running: sessions
      .filter(s => !s.isEnded && !helperKeys.has(s.sessionKey) && isWorking(s))
      .map(s => ({ id: `run ${s.sessionKey}`, name: s.name })),
    mayRunSessions: sessions.length > 0 || page.unreadSessions > 0 || isMissingSome,
  }
}

/** Status `o` with each helper named by its session, and blocked only while `team` says its session waits. */
export function withTeam(o: SessionStatus, { names, needs }: StepsTeam): SessionStatus {
  const held = new Set(needs.flatMap(n => (n.isHolding && n.childId !== null ? [n.childId] : [])))

  return {
    ...o,
    children: o.children.map((c): Child => {
      const isStaleBlock = c.delegateState === 'blocked' && !held.has(c.id)
      const delegateState = held.has(c.id) ? 'blocked' : isStaleBlock ? 'working' : c.delegateState
      return { ...c, name: names.get(c.id) ?? c.name, delegateState }
    }),
  }
}
