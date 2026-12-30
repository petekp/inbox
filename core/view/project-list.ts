import type { SessionKey, SummaryStep } from '../domain/session-tree'
import { PROJECTS_COPY, projectsPage, type Project } from './projects-page'
import { isPutAway, sessionOf, type PutAway } from './put-away'
import {
  everyUnder,
  isCoordinator,
  isOpenRow,
  keepsShownOrder,
  sessionSentence,
  type CardRow,
  type ShownOrder,
} from './scoped-cards'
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
  /** Under its name: the question, why its agent stopped, the step it is on, or what it did last. */
  words: string
  /** Null for a project with no goal or no steps. */
  line: ProjectLine | null
  /** Whether it is after the gap, among the projects that were quiet as the person came. */
  isQuiet: boolean
  /** Whether it shows only its name. */
  isOneLine: boolean
  /** The session whose page a press opens. */
  opens: SessionKey
  /** What waits on the person in it, which a press opens in place instead of the page. */
  row: CardRow | null
}

export type ProjectList = {
  projects: ListedProject[]
  /** The project of the page's own session, or null while no read has reached it. */
  own: Pick<ListedProject, 'id' | 'name'> | null
  /** The ids in `putAway` whose session was read and no longer has the row. */
  gone: readonly string[]
  order: ShownOrder
}

/** What the shown order says of the form a project had, so it keeps that form while the person stays. */
const FORM = {
  quiet: (p: { id: string }) => `quiet ${p.id}`,
  oneLine: (p: { id: string }) => `one line ${p.id}`,
  row: (id: string) => `row ${id}`,
  lead: (key: SessionKey) => `lead ${key}`,
}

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

/** A coordinator's step is under way also while only a session it runs works. */
function wordsOf(row: CardRow | null, state: ProjectState, lead: ScopedStatusNode, { now }: Project): string {
  if (row) return row.is === 'agent' ? row.agent.title : row.row.ask.title
  const isOnStep = state === 'working' && (lead.isWorking || isCoordinator(lead))

  return (isOnStep && stepOn(lead)?.name) || (now.unread ?? now.text ?? sessionSentence(lead) ?? PROJECTS_COPY.idle)
}

/**
 * Every project of the person, for a tab with nothing of its own to show: those with something that waits, those whose
 * agent stopped, those under way, then the quiet and the finished. `order` is what the last draw showed. Each project
 * keeps its place, its form and its row until the person comes to the page again, which `isOpening` says, and a new one
 * comes last of its group. A row in `putAway` counts as none until it asks something else. One in `inUse`, which the
 * person has open or has just pressed, stays also when its session can't be read. The list is empty while the page's own
 * project is the only one and nothing waits in it.
 */
export function projectList(
  view: ScopedView,
  pageKey: SessionKey,
  {
    order = [],
    isOpening = false,
    inUse = new Set(),
    putAway = [],
  }: { order?: ShownOrder; isOpening?: boolean; inUse?: ReadonlySet<string>; putAway?: readonly PutAway[] } = {},
): ProjectList {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const shownBefore = new Set(order.filter(p => p.left === null).map(p => p.id))
  const isKept = (form: string) => !isOpening && shownBefore.has(form)
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const unreadable = new Set([
    ...view.degradedSources.flatMap(d => d.affectedSessionKeys),
    ...[...nodes.values()].filter(n => n.state === 'unreachable').map(n => n.sessionKey),
  ])
  const all = projectsPage(view, []).projects
  const rowsOf = ({ goals, quiet }: Project): CardRow[] =>
    [...goals, ...quiet].flatMap(g => [...g.rows, ...g.more]).flatMap(r => (r.is === 'pr' ? [] : [r]))

  const waitingIn = (project: Project): CardRow | null => {
    const offered = rowsOf(project)
      .filter(r => inUse.has(r.id) || (!unreadable.has(sessionOf(r)) && !isPutAway(r, putAway)))
      .sort((a, b) => waitRank(a) - waitRank(b))
    const staying = (r: CardRow) =>
      inUse.has(r.id) || (shownBefore.has(FORM.row(r.id)) && (!isOpening || !isOpenRow(r)))

    return offered.find(staying) ?? offered.find(isOpenRow) ?? null
  }
  const listed = all.flatMap((project): ListedProject[] => {
    const { id, name, owner, goals, quiet } = project
    const lead = leadOf(
      [...goals, ...quiet].flatMap(g => nodes.get(g.sessionKey) ?? []),
      n => isKept(FORM.lead(n.sessionKey)),
    )
    if (!lead) return []
    const row = waitingIn(project)
    const line = lineOf(lead)
    const isWorking = [...goals, ...quiet].some(g => g.isWorking)
    const restingState = isWorking ? 'working' : line?.isReached ? 'done' : 'idle'
    const state = row === null ? restingState : isStop(row) ? 'stopped' : 'asks'
    const isAtRest = state === 'idle' || state === 'done'
    const isAllSaidByName = isAtRest && project.now.unread === null
    const wasListed = isKept(id)
    const isOpened = row !== null && inUse.has(row.id)
    const words = wordsOf(row, state, lead, project)

    return [
      {
        id,
        name,
        label: `${name}, ${SPOKEN[state]}${state === 'done' ? '' : `: ${words}`}`,
        owner,
        state,
        words,
        line,
        isQuiet: wasListed ? isKept(FORM.quiet(project)) : isAtRest,
        isOneLine: !isOpened && (wasListed ? isKept(FORM.oneLine(project)) : isAllSaidByName),
        opens: lead.sessionKey,
        row,
      },
    ]
  })
  const own = all.find(p => p.sessions.includes(pageKey)) ?? null
  const isOnlyOwn = listed.every(p => p.id === own?.id && p.row === null)
  const placeOf = (p: ListedProject) => Number(p.isQuiet) * PROJECT_STATES.length + PROJECT_STATES.indexOf(p.state)
  const projects = inShownOrder(
    (isOnlyOwn ? [] : listed).sort((a, b) => placeOf(a) - placeOf(b)),
    p => p.id,
  ).sort((a, b) => Number(a.isQuiet) - Number(b.isQuiet))
  const everyId = new Set(all.flatMap(rowsOf).map(r => r.id))
  const isRead = (key: SessionKey) => {
    const node = nodes.get(key)
    return node !== undefined && !node.isUnread && node.state !== 'ended' && !unreadable.has(key)
  }

  return {
    projects,
    own,
    gone: putAway.filter(p => isRead(p.sessionKey) && !everyId.has(p.id)).map(p => p.id),
    order: orderWith(
      projects.flatMap(p => [
        p.id,
        FORM.lead(p.opens),
        ...(p.isQuiet ? [FORM.quiet(p)] : []),
        ...(p.isOneLine ? [FORM.oneLine(p)] : []),
        ...(p.row ? [FORM.row(p.row.id)] : []),
      ]),
    ),
  }
}
