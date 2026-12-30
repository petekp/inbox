import type { SessionKey, SummaryStep } from '../domain/session-tree'
import { PROJECTS_COPY, projectsPage, type Project } from './projects-page'
import { isPutAway, sessionOf, type PutAway } from './put-away'
import { everyUnder, holdsUp, isCoordinator, isOpenRow, type CardRow } from './scoped-cards'
import { isStopping } from './scoped-groups'
import type { ScopedStatusNode, ScopedView } from './scoped-view'

/** How a project stands. The list shows the projects in this order, with a gap before the `idle` ones. */
const PROJECT_STATES = ['asks', 'stopped', 'working', 'idle', 'done'] as const
type ProjectState = (typeof PROJECT_STATES)[number]

/** The line at the end of a project's row: one part for each step of its goal, or one closed part once the goal `isReached`. */
export type ProjectLine = { steps: readonly SummaryStep['state'][]; isReached: boolean }

/** One project as an empty tab lists it. */
export type ListedProject = {
  id: string
  name: string
  /** What a screen reader says of it. */
  label: string
  /** The rest of its repository's path, where another project in the list has the same name. */
  owner: string | null
  state: ProjectState
  /** Under its name: the question, why its agent stopped, the step it is on, what it did last, or that it ended. */
  words: string
  /** Null for a project with no goal or no steps. */
  line: ProjectLine | null
  /** Whether it is among the projects after the gap, which were quiet as the person came. */
  isQuiet: boolean
  /** Whether it shows only its name. */
  isOneLine: boolean
  /** The session whose page a press opens, or null once its last session ended. */
  opens: SessionKey | null
  /** What waits on the person in it, which a press opens in place instead of the page. */
  row: CardRow | null
}

export type ProjectList = {
  projects: ListedProject[]
  /** The ids in `putAway` whose session was read and no longer has the row. */
  gone: readonly string[]
}

/** Said of a project whose last session ended while the person looks. */
const ENDED = 'Ended'

/** How many ended projects the list keeps before it sorts afresh, since a pane can stay in sight for days. */
const MAX_ENDED = 10

/** How `label` names each state. */
const SPOKEN: Record<ProjectState, string> = {
  asks: 'asks',
  stopped: 'stopped',
  working: 'working',
  idle: 'quiet',
  done: 'finished',
}

const isStop = (r: CardRow): boolean => r.is === 'ask' && r.row.ask.kind === 'stop'

/** A project shows one row, so what the person can answer here comes before an agent that waits in its own terminal. */
const waitRank = (r: CardRow): number => (isStop(r) ? 2 : r.is === 'agent' ? 1 : 0)

/** Once a question in `rows` stopped its agent, the first open dialog, or that question when no dialog is open. */
function firstOnceStopped(rows: readonly CardRow[]): CardRow | null {
  const asks = rows.flatMap(r => (r.is === 'ask' && !isStop(r) ? [r] : []))
  const stopping = asks.find(r => isStopping(r.row))

  return stopping === undefined ? null : (asks.find(r => holdsUp(r.row)) ?? stopping)
}

/**
 * The session whose goal a project's line shows: its coordinator that has a goal, else the session that worked last. Of
 * two that both work or both rest, the one that `wasLead` stays, so a save in the other does not swap them.
 */
function leadOf(
  nodes: readonly ScopedStatusNode[],
  wasLead: (n: ScopedStatusNode) => boolean,
): ScopedStatusNode | undefined {
  const latest = [...nodes].sort(
    (a, b) =>
      Number(b.isWorking) - Number(a.isWorking) || Number(wasLead(b)) - Number(wasLead(a)) || b.writtenAt - a.writtenAt,
  )

  return latest.find(n => isCoordinator(n) && n.steps.length > 0) ?? latest[0]
}

function lineOf({ steps }: ScopedStatusNode): ProjectLine | null {
  if (steps.length === 0) return null

  return { steps: steps.map(s => s.state), isReached: steps.every(s => s.state === 'done') }
}

const stepOn = ({ steps }: ScopedStatusNode): SummaryStep | undefined => {
  const underWay = steps.filter(s => s.state === 'under-way')
  return underWay.find(s => s.isRunning) ?? underWay[0]
}

/**
 * The step that a session at work in the project is on: that of `lead` when it works. Of the others the first by key,
 * so a save in one does not swap them.
 */
function stepUnderWay(sessions: readonly ScopedStatusNode[], lead: ScopedStatusNode): SummaryStep | undefined {
  const others = sessions.filter(n => n !== lead).sort((a, b) => (a.sessionKey < b.sessionKey ? -1 : 1))

  return [lead, ...others].flatMap(n => (n.isWorking ? (stepOn(n) ?? []) : []))[0]
}

/**
 * Every project of the person, for a tab with nothing of its own to show: those with something that waits, those whose
 * agent stopped, those under way, then the quiet and the finished. `last` is what the last draw showed. Each project in
 * it keeps its place, its form and its row, also once its last session ended, and a new one comes after them all, until
 * `isSorting` sorts the list afresh, as more than `MAX_ENDED` ended ones do while no row is in use. A row in `putAway`
 * counts as none until it asks something else. One in `inUse`, which the person has open or has just pressed, stays also
 * when its session can't be read. The list is empty while the page's own project is the only one and nothing waits in it.
 */
export function projectList(
  view: ScopedView,
  pageKey: SessionKey,
  {
    last = [],
    isSorting = false,
    inUse = new Set(),
    putAway = [],
  }: {
    last?: readonly ListedProject[]
    isSorting?: boolean
    inUse?: ReadonlySet<string>
    putAway?: readonly PutAway[]
  } = {},
): ProjectList {
  const kept = new Map((isSorting ? [] : last).map((p, place) => [p.id, { ...p, place }]))
  const rowsBefore = new Set(last.map(p => p.row?.id))
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const unreadable = new Set([
    ...view.degradedSources.flatMap(d => d.affectedSessionKeys),
    ...[...nodes.values()].filter(n => n.state === 'unreachable').map(n => n.sessionKey),
  ])
  const all = projectsPage(view, []).projects
  const ids = new Set(all.map(p => p.id))
  const movedFrom = ({ sessions }: Project) =>
    [...kept.values()].find(p => !ids.has(p.id) && p.opens !== null && sessions.includes(p.opens))
  const before = new Map(all.map(p => [p.id, kept.get(p.id) ?? movedFrom(p)]))
  const rowsOf = ({ goals, quiet }: Project): CardRow[] =>
    [...goals, ...quiet].flatMap(g => [...g.rows, ...g.more]).flatMap(r => (r.is === 'pr' ? [] : [r]))

  const waitingIn = (project: Project): CardRow | null => {
    const offered = rowsOf(project)
      .filter(r => inUse.has(r.id) || (!unreadable.has(sessionOf(r)) && !isPutAway(r, putAway)))
      .sort((a, b) => waitRank(a) - waitRank(b))
    const staying = (r: CardRow) => inUse.has(r.id) || (rowsBefore.has(r.id) && (!isSorting || !isOpenRow(r)))

    const open = offered.filter(isOpenRow)

    return offered.find(staying) ?? firstOnceStopped(open) ?? open[0] ?? null
  }
  const listed = all.flatMap((project): ListedProject[] => {
    const { id, name, owner, goals, quiet, now } = project
    const was = before.get(id)
    const lead = leadOf(
      [...goals, ...quiet].flatMap(g => nodes.get(g.sessionKey) ?? []),
      n => n.sessionKey === was?.opens,
    )
    if (!lead) return []
    const row = waitingIn(project)
    const line = lineOf(lead)
    const isWorking = [...goals, ...quiet].some(g => g.isWorking)
    const restingState = isWorking ? 'working' : line?.isReached ? 'done' : 'idle'
    const state = row === null ? restingState : isStop(row) ? 'stopped' : 'asks'
    const isAtRest = state === 'idle' || state === 'done'
    const isAllSaidByName = isAtRest && now.unread === null
    const isOpened = row !== null && inUse.has(row.id)
    const sessions = project.sessions.flatMap(key => nodes.get(key) ?? [])
    const working = stepUnderWay(sessions, lead)?.name ?? now.unread ?? PROJECTS_COPY.working
    const resting = isWorking ? working : (now.unread ?? now.text ?? PROJECTS_COPY.idle)
    const asked = row && (row.is === 'agent' ? row.agent.title : row.row.ask.title)
    const words = asked ?? resting

    return [
      {
        id,
        name,
        label: `${name}, ${SPOKEN[state]}${state === 'done' ? '' : `: ${words}`}`,
        owner,
        state,
        words,
        line,
        isQuiet: was?.isQuiet ?? isAtRest,
        isOneLine: !isOpened && (was?.isOneLine ?? isAllSaidByName),
        opens: lead.sessionKey,
        row,
      },
    ]
  })
  const sessionsListed = new Set(all.flatMap(p => p.sessions))
  const isListed = new Set(listed.map(p => p.id))
  const ended = [...kept.values()].flatMap(({ place: _, ...was }): ListedProject[] =>
    isListed.has(was.id) || (was.opens !== null && sessionsListed.has(was.opens))
      ? []
      : [{ ...was, state: 'idle', words: ENDED, label: `${was.name}, ended`, opens: null, row: null }],
  )
  const hasTooManyEnded = ended.length > MAX_ENDED && inUse.size === 0
  if (hasTooManyEnded) return projectList(view, pageKey, { last, isSorting: true, putAway })

  const projects = [...listed, ...ended]
  const own = all.find(p => p.sessions.includes(pageKey))
  const isOnlyOwn = projects.every(p => p.id === own?.id && p.row === null)
  const placeOf = (p: ListedProject) => (kept.get(p.id) ?? before.get(p.id))?.place ?? kept.size
  const everyId = new Set(all.flatMap(rowsOf).map(r => r.id))
  const isRead = (key: SessionKey) => {
    const node = nodes.get(key)
    return node !== undefined && !node.isUnread && node.state !== 'ended' && !unreadable.has(key)
  }

  return {
    projects: isOnlyOwn
      ? []
      : projects.sort(
          (a, b) => placeOf(a) - placeOf(b) || PROJECT_STATES.indexOf(a.state) - PROJECT_STATES.indexOf(b.state),
        ),
    gone: putAway.filter(p => isRead(p.sessionKey) && !everyId.has(p.id)).map(p => p.id),
  }
}
