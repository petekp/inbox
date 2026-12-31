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
  /** What its icon shows where it has no picture: the first letter of its name. */
  letter: string
  /** The id of its Space in Herdr, which has its picture and its color, or null where no terminal of it names one. */
  space: string | null
  /** What a screen reader says of it. */
  label: string
  /** Its line: the question, what its agent waits for or why it stopped, or that its session can't be reached. */
  words: string
  /** What waits on the person in it, which a press opens in place, or what waited last. */
  row: CardRow
  /** Whether the session of what waited can't be read, which `words` says. */
  isUnread: boolean
  /** Whether nothing waits in it any more, so it goes once the person stops using the list. */
  hasLeft: boolean
}

export type ProjectList = {
  projects: ListedProject[]
  /** The ids in `putAway` whose session was read and no longer has the row. */
  gone: readonly string[]
}

/** The first letter or digit of `name`, as a capital. */
const letterOf = (name: string): string => (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '').toUpperCase()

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
 * Each project in it keeps its place and its row, and a new one comes after them all, until `isSorting` sorts the list
 * afresh. A project whose row the person settled goes. One whose row went another way keeps its line as it was while
 * `isListInUse` says that the person uses the list (`hasLeft`). A row that is with its agent counts as none, and one in
 * `putAway` until it asks something else. One in `inUse`, which the person has open or has just pressed, stays also when
 * its session can't be read. `spaceOf` gives the Herdr Space of a session.
 */
export function projectList(
  view: ScopedView,
  pageKey: SessionKey | null,
  {
    last = [],
    isSorting = false,
    inUse = new Set(),
    isListInUse = false,
    putAway = [],
    spaceOf = () => null,
  }: {
    last?: readonly ListedProject[]
    isSorting?: boolean
    inUse?: ReadonlySet<string>
    isListInUse?: boolean
    putAway?: readonly PutAway[]
    spaceOf?: (session: SessionKey) => string | null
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
  const withNoneWaiting = (was: ListedProject, unread: string | null): ListedProject[] => {
    if (isPressed(was.row, putAway)) return []
    if (unread !== null && !was.hasLeft)
      return [{ ...was, words: unread, label: `${was.name}, ${unread}`, isUnread: true }]

    return isListInUse ? [{ ...was, hasLeft: true }] : []
  }

  const placed = new Map<string, number>()
  const listed = all.flatMap((project): ListedProject[] => {
    const { id, owner, now } = project
    const was = keptAs(project)
    if (was) placed.set(id, kept.indexOf(was))
    const name = owner === null ? project.name : `${owner}/${project.name}`
    const row = waitingIn(project)
    if (row === null) return was ? withNoneWaiting({ ...was, id, name }, now.unread) : []
    const words = row.is === 'agent' ? row.agent.title : row.row.ask.title
    const space = [sessionOf(row), ...project.sessions].map(spaceOf).find(s => s !== null) ?? null
    const label = `${name}, ${isStop(row) ? 'stopped' : 'asks'}: ${words}`
    const letter = letterOf(project.name)

    return [{ id, name, letter, space, label, words, row, isUnread: false, hasLeft: false }]
  })
  const placesTaken = new Set(placed.values())
  const left = kept.flatMap((was, place) => {
    if (placesTaken.has(place)) return []
    placed.set(was.id, place)

    return withNoneWaiting(was, unreadable.has(sessionOf(was.row)) ? UNREAD_NOTES[1] : null)
  })
  const projects = [...listed, ...left]
  const placeOf = (p: ListedProject) => placed.get(p.id) ?? kept.length
  const everyId = new Set(all.flatMap(rowsOf).map(r => r.id))
  const isRead = (key: SessionKey) => {
    const node = nodes.get(key)
    return node !== undefined && node.state !== 'ended' && !unreadable.has(key)
  }

  return {
    projects: projects.sort((a, b) => placeOf(a) - placeOf(b) || Number(isStop(a.row)) - Number(isStop(b.row))),
    gone: putAway.filter(p => isRead(p.sessionKey) && !everyId.has(p.id)).map(p => p.id),
  }
}
