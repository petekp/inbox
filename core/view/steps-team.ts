import type { Child, SessionStatus } from '../../types'
import { sessionDisplayName, type SessionKey } from '../domain/session-tree'
import { isDelegateSettled } from '../domain/status-children'
import { everyRunSession, helperNames, helperSessions } from './coordinator-page'
import type { CoordinatorPage, PageBlockedAgent, RunSession } from './coordinator-page'
import { holdsUp } from './scoped-cards'
import { scopedAskId, scopedAskMark } from './scoped-plan'
import type { LiveTerminal, ScopedAskRow } from './scoped-view'
import type { StatusAskRow } from './status-page-parts'

/**
 * Something that waits on the person in a session a coordinator runs. `ask` names its row on the coordinator's Asks
 * tab, and `from` the session it is in.
 */
export type TeamNeed = Pick<StatusAskRow, 'mark' | 'tone' | 'text' | 'ask'> & {
  from: string | null
  /** The helper in the coordinator's Status whose work it is about, or null. */
  childId: string | null
  /** Whether its session can do nothing until the person acts, as at a stopped turn or an open dialog. */
  isHolding: boolean
}

/** What the sessions a coordinator runs add to its Status. */
export type StepsTeam = {
  /** The name of each helper's session, by the helper's id in the Status. */
  names: ReadonlyMap<string, string>
  needs: readonly TeamNeed[]
  /** The sessions that work now and are no helper in the Status. */
  running: readonly { id: string; name: string }[]
  /** Whether each session says that nothing in it needs the person, and each helper is one of those sessions or settled. */
  needsNothing: boolean
}

/** The helper that leads to each session, by the session's key: its own, or the one that runs it at any depth. */
function helperBySession(
  helpers: ReadonlyMap<string, SessionKey>,
  sessions: readonly RunSession[],
): ReadonlyMap<SessionKey, string> {
  const ownHelper = new Map([...helpers].map(([id, key]) => [key, id]))
  const pairsOf = (s: RunSession, above: string | null): [SessionKey, string][] => {
    const id = ownHelper.get(s.sessionKey) ?? above
    return [
      ...(id === null ? [] : [[s.sessionKey, id] as [SessionKey, string]]),
      ...s.under.flatMap(u => pairsOf(u, id)),
    ]
  }

  return new Map(sessions.flatMap(s => pairsOf(s, null)))
}

/**
 * Whether `row`, from the session of helper `c` or one it runs, is about the work the Status links `c` to. A row from
 * before that work, or from after its last run, is about something the Status does not know.
 */
function isAboutWorkOf(c: Child, row: ScopedAskRow): boolean {
  const isHeldUpNow = holdsUp(row) && c.endedAt === null
  const workStartedAt = Math.max(c.startedAt, c.movedAt ?? -Infinity)
  const isWithinRun = row.ask.at >= workStartedAt && (c.endedAt === null || row.ask.at <= c.endedAt)

  return isHeldUpNow || isWithinRun
}

export function teamOf(
  page: CoordinatorPage,
  children: readonly Child[],
  host: string,
  terminals: readonly LiveTerminal[],
  isMissingSome: boolean,
  now: number,
): StepsTeam {
  const { sessions } = page
  const helpers = helperSessions(children, host, terminals)
  const helperOf = helperBySession(helpers, sessions)
  const all = sessions.flatMap(everyRunSession)
  const nameOf = new Map(all.map(s => [s.sessionKey, s.name]))
  const isEverySessionRead = page.unreadSessions === 0 && !isMissingSome
  const isHelperRead = (c: Child) => nameOf.has(helpers.get(c.id) ?? '')
  const isEveryHelperKnown = children.every(c => c.kind !== 'delegate' || isHelperRead(c) || isDelegateSettled(c, now))
  const helperFor = (row: ScopedAskRow) => {
    const helper = children.find(c => c.id === helperOf.get(row.sessionKey))
    return helper && isAboutWorkOf(helper, row) ? helper.id : null
  }
  const askNeed = (row: ScopedAskRow): TeamNeed => {
    const { mark, tone, kind } = {
      mark: scopedAskMark(row).text,
      tone: row.ask.kind === 'task' ? ('tasks' as const) : ('needsYou' as const),
      kind: row.ask.kind === 'question' || row.ask.kind === 'task' ? row.ask.kind : ('other' as const),
    }
    return {
      mark,
      tone,
      text: row.ask.title,
      ask: { id: scopedAskId(row), kind },
      from: nameOf.get(row.sessionKey) ?? sessionDisplayName(row.sessionName),
      childId: helperFor(row),
      isHolding: holdsUp(row),
    }
  }
  const agentNeed = (a: PageBlockedAgent): TeamNeed => {
    const isOwnHelper = a.startedBy === null
    const own = isOwnHelper ? children.find(c => c.endedAt === null && c.ref === a.ref) : undefined
    const bySession = a.opens === null ? undefined : helperOf.get(a.opens)
    return {
      mark: a.mark.text,
      tone: a.mark.tone,
      text: a.title,
      ask: { id: a.id, kind: 'other' },
      from: a.startedBy?.name ?? null,
      childId: own?.id ?? bySession ?? null,
      isHolding: true,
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
    running: sessions
      .filter(s => !s.isEnded && !helperKeys.has(s.sessionKey) && isWorking(s))
      .map(s => ({ id: `run ${s.sessionKey}`, name: s.name })),
    needsNothing: isEverySessionRead && isEveryHelperKnown && all.every(s => s.needsNothing),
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
