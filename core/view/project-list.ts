import type { SessionKey } from '../domain/session-tree'
import { projectsPage, UNREAD_NOTES, type Project } from './projects-page'
import { isPutAway, sessionOf, type PutAway } from './put-away'
import { everyUnder, holdsUp, isOpenRow, type CardRow } from './scoped-cards'
import { isStopping } from './scoped-groups'
import type { ScopedView } from './scoped-view'

/** One project that needs the person, as an empty tab lists it. */
export type ListedProject = {
  id: string
  /** Its name, after the rest of its repository's path where another project has the same name. */
  name: string
  /** What a screen reader says of it. */
  label: string
  /** Beside its name: the question, what its agent waits for or why it stopped, or that nothing waits any more. */
  words: string
  /** What waits on the person in it, which a press opens in place, or once `isOver`, what waited last. */
  row: CardRow
  /** Whether what waited was settled elsewhere, so the project only keeps its place while the person looks. */
  isOver: boolean
}

export type ProjectList = {
  projects: ListedProject[]
  /** The ids in `putAway` whose session was read and no longer has the row. */
  gone: readonly string[]
}

/** Said of a project that needed the person until something settled it elsewhere. */
const OVER = 'Nothing needed now'

/** How many projects with nothing left to do the list keeps before it sorts afresh, since a pane can stay in sight for days. */
const MAX_OVER = 10

/** Whether something settled what `project` needed, so it says so until it goes, also once its session can't be read. */
const isSettled = (project: ListedProject): boolean => project.isOver && project.words === OVER

const isStop = (r: CardRow): boolean => r.is === 'ask' && r.row.ask.kind === 'stop'

/** A project shows one row, so what the person can answer here comes before an agent that waits in its own terminal. */
const waitRank = (r: CardRow): number => (isStop(r) ? 2 : r.is === 'agent' ? 1 : 0)

/** Once a question in `rows` stopped its agent, the first open dialog, or that question when no dialog is open. */
function firstOnceStopped(rows: readonly CardRow[]): CardRow | null {
  const asks = rows.flatMap(r => (r.is === 'ask' && !isStop(r) ? [r] : []))
  const stopping = asks.find(r => isStopping(r.row))

  return stopping === undefined ? null : (asks.find(r => holdsUp(r.row)) ?? stopping)
}

/** Whether the person answered `row`, or their message about it is on its way. */
const isWithAgent = (row: CardRow): boolean => row.is === 'ask' && row.row.ask.isWithAgent === true

/** Whether a press of the person settled `row` or put it away, or is on its way to its agent. */
function isPressed(row: CardRow, putAway: readonly PutAway[]): boolean {
  const feedback = row.is === 'ask' ? row.row.ask.feedback : null
  const isAnswered = feedback != null && !feedback.isExplaining && !feedback.explained

  return !isOpenRow(row) || isPutAway(row, putAway) || isAnswered || isWithAgent(row)
}

/** Whether session `key` asks `row` itself, so its own page has it. A helper with no session opens on the one that started it. */
const isAskedBy = (row: CardRow, key: SessionKey | null): boolean =>
  sessionOf(row) === key && !(row.is === 'agent' && row.agent.startedBy?.sessionKey === key)

/**
 * The projects that need the person, for a tab of session `pageKey` with nothing of its own to show, leaving out what
 * that session asks: those where something waits, then those whose agent stopped. `last` is what the last draw showed.
 * Each project in it keeps its place and its row, also once the row was settled elsewhere (`isOver`), and a new one comes
 * after them all, until `isSorting` sorts the list afresh, as more than `MAX_OVER` such projects do while no row is in
 * use. With only such projects left, the list is empty, unless the session of one can't be read. A project whose row the
 * person settled goes. A row that is with its agent counts as none, and one in `putAway` until it asks something else.
 * One in `inUse`, which the person has open or has just pressed, stays also when its session can't be read.
 */
export function projectList(
  view: ScopedView,
  pageKey: SessionKey | null,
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
  const kept = isSorting ? [] : last
  const rowsBefore = new Set(last.map(p => p.row.id))
  const nodes = new Map(view.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const unreadable = new Set([
    ...view.degradedSources.flatMap(d => d.affectedSessionKeys),
    ...[...nodes.values()].filter(n => n.isUnread || n.state === 'unreachable').map(n => n.sessionKey),
  ])
  const all = projectsPage(view, []).projects
  const ids = new Set(all.map(p => p.id))
  const keptAs = ({ id, sessions }: Project) =>
    kept.find(p => p.id === id) ?? kept.find(p => !ids.has(p.id) && sessions.includes(sessionOf(p.row)))
  const rowsOf = ({ goals, quiet }: Project): CardRow[] => [...goals, ...quiet].flatMap(g => [...g.rows, ...g.more])

  const isOffered = (r: CardRow) => !unreadable.has(sessionOf(r)) && !isPutAway(r, putAway) && !isWithAgent(r)
  const waitingIn = (project: Project): CardRow | null => {
    const offered = rowsOf(project)
      .filter(r => !isAskedBy(r, pageKey))
      .filter(r => inUse.has(r.id) || isOffered(r))
      .sort((a, b) => waitRank(a) - waitRank(b))
    const staying = (r: CardRow) => inUse.has(r.id) || (rowsBefore.has(r.id) && (!isSorting || !isOpenRow(r)))

    const open = offered.filter(isOpenRow)

    return offered.find(staying) ?? firstOnceStopped(open) ?? open[0] ?? null
  }
  const overAs = (was: ListedProject, unread?: string): ListedProject[] => {
    if (isPressed(was.row, putAway)) return []
    const words = isSettled(was) ? OVER : (unread ?? OVER)

    return [{ ...was, words, label: `${was.name}, ${words}`, isOver: true }]
  }

  const placed = new Map<string, number>()
  const listed = all.flatMap((project): ListedProject[] => {
    const { id, owner, now } = project
    const was = keptAs(project)
    if (was) placed.set(id, kept.indexOf(was))
    const name = owner === null ? project.name : `${owner}/${project.name}`
    const row = waitingIn(project)
    if (row === null) return was ? overAs({ ...was, id, name }, now.unread ?? undefined) : []
    const words = row.is === 'agent' ? row.agent.title : row.row.ask.title

    return [{ id, name, label: `${name}, ${isStop(row) ? 'stopped' : 'asks'}: ${words}`, words, row, isOver: false }]
  })
  const placesTaken = new Set(placed.values())
  const left = kept.flatMap((was, place) => {
    if (placesTaken.has(place)) return []
    placed.set(was.id, place)

    return overAs(was, unreadable.has(sessionOf(was.row)) ? UNREAD_NOTES[1] : undefined)
  })
  const projects = [...listed, ...left]
  const isTooLong = projects.filter(p => p.isOver).length > MAX_OVER && inUse.size === 0
  if (isTooLong) return projectList(view, pageKey, { last, isSorting: true, putAway })

  const isAnyLeft = projects.some(p => !isSettled(p))
  const placeOf = (p: ListedProject) => placed.get(p.id) ?? kept.length
  const everyId = new Set(all.flatMap(rowsOf).map(r => r.id))
  const isRead = (key: SessionKey) => {
    const node = nodes.get(key)
    return node !== undefined && node.state !== 'ended' && !unreadable.has(key)
  }

  return {
    projects: isAnyLeft
      ? projects.sort((a, b) => placeOf(a) - placeOf(b) || Number(isStop(a.row)) - Number(isStop(b.row)))
      : [],
    gone: putAway.filter(p => isRead(p.sessionKey) && !everyId.has(p.id)).map(p => p.id),
  }
}
