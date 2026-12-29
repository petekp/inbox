import { everyUnder } from './scoped-cards'
import { scopedAskId } from './scoped-plan'
import { isWaiting, type Project, type ProjectGoal, type ProjectRow } from './projects-page'
import type { ScopedAskRow, ScopedPrRow, ScopedStatusNode, ScopedView } from './scoped-view'

/**
 * The rows the person pressed since the page was last arranged, by id, and what each press asked for. A row whose press
 * `closes` it goes once its agent has closed it. One whose press `stays` keeps its place then too.
 */
export type PressedRows = ReadonlyMap<string, 'closes' | 'stays'>

const prId = (row: ScopedPrRow): string => `scoped:${row.key}`

/** What a row says, without what a press checks and the time its age counts from. */
const saidBy = ({ ask: { rowVersion: _, at: _at, ...said } }: ScopedAskRow): string => JSON.stringify(said)

/** Whether two copies of a row draw the same lines. */
export const saysTheSame = (a: ScopedAskRow, b: ScopedAskRow): boolean => a.ask === b.ask || saidBy(a) === saidBy(b)

type Live = {
  view: ScopedView
  pressed: PressedRows
  /** Whether the live copy of a row draws as the one on the page does, so the page can take it. */
  isSame: (shown: ScopedAskRow, now: ScopedAskRow) => boolean
}

/** `shown` with the changes the person's own presses made, from the rows as they are now. */
function stillRows<T>(
  shown: readonly T[],
  now: readonly T[],
  pressed: PressedRows,
  idOf: (row: T) => string,
  heldOf: (row: T, now: T | undefined) => T,
  isSettled: (id: string) => boolean = () => false,
): T[] {
  const nowById = new Map(now.map(row => [idOf(row), row]))
  const shownIds = new Set(shown.map(idOf))
  const kept = shown.flatMap(row => {
    const id = idOf(row)
    if (isSettled(id)) return []
    const press = pressed.get(id)
    const live = nowById.get(id)
    if (press === undefined) return [heldOf(row, live)]
    if (live !== undefined) return [live]
    return press === 'closes' ? [] : [row]
  })
  const cameBack = now.filter(row => pressed.has(idOf(row)) && !shownIds.has(idOf(row)))

  return [...kept, ...cameBack]
}

/**
 * The page as the person looks at it: `shown`, what it was last drawn from, with only the changes their own presses
 * made. Every other change waits until the page is arranged again. A row that closed elsewhere stays in it.
 */
export function stillView(shown: ScopedView, { view: live, pressed, isSame }: Live): ScopedView {
  const settledNow = new Set(live.settled.asks.map(scopedAskId))
  const heldAsk = (row: ScopedAskRow, now: ScopedAskRow | undefined) =>
    now !== undefined && isSame(row, now) ? { ...row, ask: now.ask } : row
  const asksOf = (rows: readonly ScopedAskRow[], now: readonly ScopedAskRow[]) =>
    stillRows(rows, now, pressed, scopedAskId, heldAsk, id => settledNow.has(id))
  const liveNodes = new Map(live.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const nodeOf = (node: ScopedStatusNode): ScopedStatusNode => ({
    ...node,
    asks: asksOf(node.asks, liveNodes.get(node.sessionKey)?.asks ?? []),
    children: node.children.map(nodeOf),
  })
  const wasShown = new Set([...shown.asks, ...shown.settled.asks].map(scopedAskId))
  const isOnPage = (row: ScopedAskRow) => wasShown.has(scopedAskId(row)) || pressed.has(scopedAskId(row))

  return {
    ...shown,
    asks: asksOf(shown.asks, live.asks),
    prs: stillRows(shown.prs, live.prs, pressed, prId, row => row),
    settled: { ...shown.settled, asks: live.settled.asks.filter(isOnPage) },
    status: { nodes: shown.status.nodes.map(nodeOf) },
  }
}

const rowsIn = (projects: readonly Project[]): ProjectRow[] =>
  projects.flatMap(p => [...p.goals, ...p.quiet].flatMap(g => [...g.rows, ...g.more]))

/** What waits to come onto a page that holds still. */
export type NewRows = {
  /** The first new row, which the button goes to. */
  firstId: string
  /** The project or row above its place that the page shows now, or null. */
  afterId: string | null
  /** The projects that have new rows. */
  names: string[]
}

/**
 * How the page `still` differs from `live`, the page as it would be drawn now: the rows that wait to come onto it, or
 * null, and the ids of its rows that nobody waits for any more. A row whose words changed waits too.
 */
export function waitingFor(
  still: readonly Project[],
  live: readonly Project[],
): { newRows: NewRows | null; closed: ReadonlySet<string> } {
  const shown = new Map(rowsIn(still).map(r => [r.id, r]))
  const now = new Set(rowsIn(live).map(r => r.id))
  const isNew = (r: ProjectRow) => {
    const was = shown.get(r.id)
    if (!isWaiting(r) || was === undefined) return isWaiting(r)
    return r.is === 'ask' && was.is === 'ask' && isWaiting(was) && isReworded(was.row, r.row)
  }
  const onPage = new Set(still.flatMap(p => [p.id, ...p.goals.flatMap(g => g.rows.map(r => r.id))]))
  const names: string[] = []
  let first: Pick<NewRows, 'firstId' | 'afterId'> | null = null
  let afterId: string | null = null
  for (const project of live) {
    if (onPage.has(project.id)) afterId = project.id
    for (const row of rowsIn([project])) {
      if (onPage.has(row.id)) afterId = row.id
      if (!isNew(row)) continue
      first ??= { firstId: row.id, afterId }
      if (!names.includes(project.name)) names.push(project.name)
    }
  }
  const closed = [...shown.values()].filter(r => r.is !== 'pr' && isWaiting(r) && !now.has(r.id)).map(r => r.id)

  return { newRows: first && { ...first, names }, closed: new Set(closed) }
}

/** Whether a row asks something else than it did, so the person has to read it again. */
function isReworded({ ask: was }: ScopedAskRow, { ask: now }: ScopedAskRow): boolean {
  if (was === now) return false
  const askedBy = ({ kind, title, command, context, options, optionDescriptions, rec, recReason }: typeof was) =>
    JSON.stringify([kind, title, command, context, options, optionDescriptions, rec, recReason])

  return askedBy(was) !== askedBy(now)
}

/**
 * The projects of `still` with what moves nothing taken from `live`: which sessions and steps work now, and what a
 * project on one line does.
 */
export function withLiveMarks(still: readonly Project[], live: readonly Project[]): Project[] {
  const projects = new Map(live.map(p => [p.id, p]))
  const goals = new Map(live.flatMap(p => [...p.goals, ...p.quiet]).map(g => [g.sessionKey, g]))
  const goalOf = (g: ProjectGoal): ProjectGoal => {
    const now = goals.get(g.sessionKey)
    if (now === undefined) return g
    const steps = new Map(now.underWay.map(s => [s.id, s]))
    const underWay = g.underWay.map(s => ({ ...s, isRunning: steps.get(s.id)?.isRunning ?? now.isWorking }))
    return { ...g, isWorking: now.isWorking, underWay }
  }

  return still.map(p => {
    const now = projects.get(p.id)?.now
    const says = now === undefined ? p.now : { ...p.now, isWorking: now.isWorking, text: now.text ?? p.now.text }
    return { ...p, now: says, goals: p.goals.map(goalOf), quiet: p.quiet.map(goalOf) }
  })
}

/** The button that brings the new rows of the projects `names` onto the page. */
export function newRowsLabel([first = '', second, ...others]: readonly string[]): string {
  if (second === undefined) return `New from ${first}`
  return others.length === 0 ? `New from ${first} and ${second}` : `New from ${first} and ${others.length + 1} more`
}
