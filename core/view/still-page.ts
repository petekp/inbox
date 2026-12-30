import { everyUnder } from './scoped-cards'
import { scopedAskId } from './scoped-plan'
import { isWaiting, type Project, type ProjectGoal, type ProjectRow } from './projects-page'
import type { ScopedAskRow, ScopedPrRow, ScopedStatusNode, ScopedView } from './scoped-view'

/**
 * What a press of the person did to its row. A row whose press `closes` it goes once its agent has closed it. One whose
 * press `stays` keeps its place then too. Once a press has brought its first change it is `over`, and the row holds
 * still again. Each press makes a new object, so a second press on a row is told from the first.
 */
export type PressedRow = { readonly then: 'closes' | 'stays' | 'over' }

/** The rows the person pressed, by id. */
export type PressedRows = ReadonlyMap<string, PressedRow>

const OVER: PressedRow = { then: 'over' }

const isActive = (press: PressedRow | undefined): boolean => press !== undefined && press.then !== 'over'

const prId = (row: ScopedPrRow): string => `scoped:${row.key}`

const said = new WeakMap<ScopedAskRow['ask'], string>()

/**
 * What an ask says, without its buttons, what a press checks or brings, the time its age counts from, what it holds
 * up, and whether its agent has stopped.
 */
export function saidBy({ ask }: ScopedAskRow): string {
  const known = said.get(ask)
  if (known !== undefined) return known
  const {
    rowVersion: _,
    at: _at,
    feedback: _f,
    hasResponse: _r,
    lastResume: _l,
    holdsUp: _h,
    steps: _s,
    actions: _b,
    stopsAgent: _p,
    ...words
  } = ask
  const text = JSON.stringify(words)
  said.set(ask, text)

  return text
}

const asksTheSame = (a: ScopedAskRow, b: ScopedAskRow): boolean => a.ask === b.ask || saidBy(a) === saidBy(b)

const offersResume = ({ ask }: ScopedAskRow): boolean => ask.actions.includes('Resume')

/** Whether two copies of a row ask the same and offer Resume alike. */
export const saysTheSame = (a: ScopedAskRow, b: ScopedAskRow): boolean =>
  asksTheSame(a, b) && offersResume(a) === offersResume(b)

const saysTheSamePr = ({ pr: a }: ScopedPrRow, { pr: b }: ScopedPrRow): boolean =>
  a === b || (a.title === b.title && a.status === b.status && a.tone === b.tone && a.needsYou === b.needsYou)

type Live = {
  view: ScopedView
  pressed: PressedRows
  /** Whether the live copy of a row draws as the one on the page does, so the page can take it. */
  isSame: (shown: ScopedAskRow, now: ScopedAskRow) => boolean
  /** Whether a press on row `id` still waits for its agent. */
  isOut: (id: string) => boolean
}

type StillView = {
  view: ScopedView
  /** The rows drawn as they were, since they closed or changed elsewhere. */
  held: ReadonlySet<string>
  /** The person's presses, with those that brought their first change over. */
  pressed: PressedRows
}

/** `shown` with the changes the person's own presses made, from the rows as they are now. */
function stillRows<T>(
  shown: readonly T[],
  now: readonly T[],
  pressed: PressedRows,
  idOf: (row: T) => string,
  heldOf: (row: T, now: T) => T,
): T[] {
  const nowById = new Map(now.map(row => [idOf(row), row]))
  const shownIds = new Set(shown.map(idOf))
  const kept = shown.flatMap(row => {
    const press = pressed.get(idOf(row))
    const live = nowById.get(idOf(row))
    if (live === undefined) return press?.then === 'closes' ? [] : [row]
    return [isActive(press) ? live : heldOf(row, live)]
  })
  const cameBack = now.filter(row => isActive(pressed.get(idOf(row))) && !shownIds.has(idOf(row)))

  return [...kept, ...cameBack]
}

const waitingIn = (view: ScopedView): Map<string, ScopedAskRow | ScopedPrRow> =>
  new Map<string, ScopedAskRow | ScopedPrRow>([
    ...view.asks.map(row => [scopedAskId(row), row] as const),
    ...view.prs.map(row => [prId(row), row] as const),
  ])

/** Whether a row waits for the same as before. A Resume its own press took away leaves it so. */
const saysAsBefore = (was: ScopedAskRow | ScopedPrRow, now: ScopedAskRow | ScopedPrRow): boolean =>
  'ask' in was ? 'ask' in now && asksTheSame(was, now) : 'pr' in now && saysTheSamePr(was, now)

/** `pressed` after a draw of `live` over `shown`. A row that a press settled can still come back, so its press goes on. */
function pressesAfter(shown: ScopedView, { view: live, pressed, isOut }: Live): PressedRows {
  const was = waitingIn(shown)
  const now = waitingIn(live)
  const settled = new Set(live.settled.asks.map(scopedAskId))
  const isDone = (id: string) => {
    const before = was.get(id)
    const after = now.get(id)
    if (isOut(id) || settled.has(id)) return false
    return after === undefined || (before !== undefined && !saysAsBefore(before, after))
  }

  return new Map([...pressed].map(([id, press]) => [id, isActive(press) && isDone(id) ? OVER : press]))
}

/** The presses that go on as the page is arranged again. */
export const pressesGoingOn = (pressed: PressedRows): PressedRows =>
  new Map([...pressed].filter(([, press]) => isActive(press)))

/**
 * The page as the person looks at it: `shown`, what it was last drawn from, with only the changes their own presses
 * made. Every other change waits until the page is arranged again. A row that closed elsewhere stays in it.
 */
export function stillView(shown: ScopedView, live: Live): StillView {
  const { view: now, pressed, isSame } = live
  const held = new Set<string>()
  const heldAsk = (row: ScopedAskRow, liveRow: ScopedAskRow): ScopedAskRow => {
    const { ask } = liveRow
    const id = scopedAskId(row)
    const isTaken = isSame(row, liveRow)
    if (!isTaken) held.add(id)
    const { at, holdsUp, steps, stopsAgent } = row.ask
    const { feedback, lastResume } = pressed.has(id) ? ask : row.ask
    const base = isTaken ? ask : row.ask
    const isUnchanged =
      base.rowVersion === row.ask.rowVersion &&
      base.hasResponse === row.ask.hasResponse &&
      feedback === row.ask.feedback &&
      lastResume === row.ask.lastResume

    return isUnchanged ? row : { ...row, ask: { ...base, at, holdsUp, steps, stopsAgent, feedback, lastResume } }
  }
  const heldPr = (row: ScopedPrRow, liveRow: ScopedPrRow): ScopedPrRow => {
    if (saysTheSamePr(row, liveRow)) return liveRow
    held.add(prId(row))
    return row
  }
  const asksOf = (rows: readonly ScopedAskRow[], nowRows: readonly ScopedAskRow[]) =>
    stillRows(rows, nowRows, pressed, scopedAskId, heldAsk)
  const liveNodes = new Map(now.status.nodes.flatMap(everyUnder).map(n => [n.sessionKey, n]))
  const nodeOf = (node: ScopedStatusNode): ScopedStatusNode => ({
    ...node,
    asks: asksOf(node.asks, liveNodes.get(node.sessionKey)?.asks ?? []),
    children: node.children.map(nodeOf),
  })
  const asks = asksOf(shown.asks, now.asks)
  const open = new Set(asks.map(scopedAskId))
  const nowOpen = new Set(now.asks.map(scopedAskId))
  for (const id of open) if (!nowOpen.has(id)) held.add(id)
  const wasSettled = new Set(shown.settled.asks.map(scopedAskId))
  const isSettledHere = (row: ScopedAskRow) => {
    const id = scopedAskId(row)
    return !open.has(id) && (wasSettled.has(id) || isActive(pressed.get(id)))
  }
  const view = {
    ...shown,
    asks,
    prs: stillRows(shown.prs, now.prs, pressed, prId, heldPr),
    settled: { ...shown.settled, asks: now.settled.asks.filter(isSettledHere) },
    status: { nodes: shown.status.nodes.map(nodeOf) },
  }

  return { view, held, pressed: pressesAfter(shown, live) }
}

/**
 * `live` with each PR of `shown` under the session it is shown under, while that session still lists it. A PR that two
 * sessions list can go from one to the other on a fetch, and it stays the same row of the page.
 */
export function withShownPrOwners(shown: ScopedView, live: ScopedView): ScopedView {
  const shownByRef = new Map(shown.prs.map(row => [row.pr.ref.toLowerCase(), row]))
  const prs = live.prs.map((row): ScopedPrRow => {
    const was = shownByRef.get(row.pr.ref.toLowerCase())
    if (was === undefined || was.key === row.key) return row
    const isListedThere = row.alsoMentionedIn.includes(was.owningSessionKey)
    if (!isListedThere) return row
    const { key, owningSessionKey, owningSessionName, owningHost, alsoMentionedIn, alsoMentionedNames } = was
    return { key, owningSessionKey, owningSessionName, owningHost, alsoMentionedIn, alsoMentionedNames, pr: row.pr }
  })

  return { ...live, prs }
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
 * null, and the ids of its rows that nobody waits for any more. A row of `held`, which the page draws as it was, waits
 * too, with its new words.
 */
export function waitingFor(
  still: readonly Project[],
  live: readonly Project[],
  held: StillView['held'],
): { newRows: NewRows | null; closed: ReadonlySet<string> } {
  const waitingIds = (projects: readonly Project[]) =>
    new Set(
      rowsIn(projects)
        .filter(isWaiting)
        .map(r => r.id),
    )
  const shown = waitingIds(still)
  const isNew = (r: ProjectRow) => isWaiting(r) && (!shown.has(r.id) || held.has(r.id))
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
  const stillWaits = waitingIds(live)
  const closed = [...shown].filter(id => !stillWaits.has(id))

  return { newRows: first && { ...first, names }, closed: new Set(closed) }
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

/**
 * The button that brings the new rows of the projects `names` onto the page. It keeps one line: `label` names the first
 * project, which a narrow page cuts, and `end` counts the others.
 */
export function newRowsLabel([first = '', ...others]: readonly string[]): { label: string; end: string } {
  return { label: `New from ${first}`, end: others.length === 0 ? '' : ` and ${others.length} more` }
}
