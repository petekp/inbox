import { sessionDisplayName, type SessionKey, type SummaryDelegate, type SummaryStep } from '../domain/session-tree'
import { barOf, type GoalBar, type GoalSegment } from './goal-bar'
import {
  blockedAgentsOf,
  everyUnder,
  holdsUp,
  isCoordinator,
  isOpenRow,
  keepsShownOrder,
  sessionSentence,
  type BlockedAgent,
  type CardRow,
  type ShownOrder,
} from './scoped-cards'
import { compareAsksOwnFirst, isStopping } from './scoped-groups'
import { scopedAskId } from './scoped-plan'
import { scopedRowOrigin, type LiveTerminal, type ScopedStatusNode, type ScopedView } from './scoped-view'
import { helperBySession, helperOfAgent, isAboutWork } from './steps-team'

/** How many rows a goal shows before the rest go behind one line. */
const GOAL_ROWS_MAX = 3

/** The most lines the step under a closed row's title takes. */
export const HELD_STEP_LINES = 2

export const PROJECTS_COPY = {
  /** `open` of the `rows` behind the line still wait. A settled row keeps the line, so the press that settled it moves nothing. */
  more: (open: number, rows: number) => (open > 0 ? `${open} more open` : `${rows} more`),
  left: (steps: readonly string[]) => `Left: ${steps.join(', ')}`,
  alsoLeft: (steps: readonly string[]) => `Also left: ${steps.join(', ')}`,
  holdsUp: (steps: readonly string[]) => `Holds up: ${steps.join(', ')}`,
  quiet: (count: number) => `${count} quiet`,
  working: 'Working',
  idle: 'Idle',
  clear: 'Nothing waiting.',
  reading: (count: number) => `Reading ${count} more ${count === 1 ? 'session' : 'sessions'}`,
  /** Before the page has anything to show. */
  readingFirst: (count: number) => `Reading ${count} ${count === 1 ? 'session' : 'sessions'}`,
  /** In place of what a notice said to do, once each session it names works again. */
  noticeWorking: 'Working again',
  /** In its place, once the notice is over and a session it names closed. */
  noticeOver: 'This is over now.',
  /** In its place, once the notice is over and a session it names still has a fault. */
  noticeOtherFault: 'There is still a problem.',
}

/**
 * One thing under a goal that needs the person. `under` is the line under its title, as "Holds up: Take deposits", and
 * `holds` the ids of the steps that line names.
 */
export type ProjectRow = CardRow & {
  under: string | null
  holds: readonly string[]
}

/** What the page says of a session it cannot read now. */
export const UNREAD_NOTES = ['unreachable', "can't be read"] as const

/** A step under way that nothing on the page holds up. `step` is its id in the goal. */
type StepUnderWay = { id: string; step: string; name: string; isRunning: boolean }

/** The goal of a session of the project, with what in it and in the sessions it runs needs the person. */
export type ProjectGoal = {
  sessionKey: SessionKey
  name: string
  /** Its app and machine, where the page needs them to tell sessions apart. */
  origin: string | null
  /** Said when its session does not answer. One that it runs is named. */
  unread: string | null
  /** The longer `unread` the page was laid out with, whose room the line keeps while All holds still. */
  unreadRoom?: string
  goal: string | null
  /** What its session does now, or null when the steps or the goal already say it. */
  sentence: string | null
  bar: GoalBar | null
  /** The steps not done. */
  left: { id: string; name: string }[]
  rows: ProjectRow[]
  /** The rows behind one line. */
  more: ProjectRow[]
  underWay: StepUnderWay[]
  /** Whether its session, or one it runs, works now. */
  isWorking: boolean
}

export type Project = {
  id: string
  name: string
  /** The rest of its repository's path, where another project on the page has the same name. */
  owner: string | null
  /** Every session in it. */
  sessions: SessionKey[]
  /** Whether it shows its goals. It does while something in it needs the person, and until they come to the page again. */
  isOpen: boolean
  goals: ProjectGoal[]
  /** The sessions of an open project in which nothing waits, and nobody worked as the person came to the page. */
  quiet: ProjectGoal[]
  /** What its busiest or latest session does now, for a project on one line. */
  now: { isWorking: boolean; text: string | null; unread: string | null; unreadRoom?: string }
}

type ProjectsPage = {
  projects: Project[]
  /** The row `Shown.pick` chose. */
  pickedId: string | null
  /** Sessions no read has reached yet, which are in no project. */
  unreadSessions: number
  order: ShownOrder
}

/** What a goal's opened list says: the steps left that no line under the goal names, or null when they name each one. */
export function stepsLeftText({ left, rows, more, underWay }: ProjectGoal, isMoreShown: boolean): string | null {
  const shown = isMoreShown ? [...rows, ...more] : rows
  const named = new Set([...shown.flatMap(r => r.holds), ...underWay.map(s => s.step)])
  const others = left.filter(s => !named.has(s.id)).map(s => s.name)
  if (others.length === 0) return null

  return others.length === left.length ? PROJECTS_COPY.left(others) : PROJECTS_COPY.alsoLeft(others)
}

/** `helperOf` is the helper of `node` that leads to each session under it. */
type Owner = { node: ScopedStatusNode; held: ScopedStatusNode[]; helperOf: ReadonlyMap<SessionKey, SummaryDelegate> }

type RepoOf = (n: ScopedStatusNode) => string | null

/**
 * The sessions whose goals the page shows, each with the sessions under it: the ones no session runs, and each
 * coordinator of another repository than the one that runs it. A session leaves out one that ended, or that no read has
 * reached, and holds the ones that one ran.
 */
function ownersIn(nodes: readonly ScopedStatusNode[], terminals: readonly LiveTerminal[], repoOf: RepoOf): Owner[] {
  const owners: Owner[] = []
  const visit = (node: ScopedStatusNode, above: Owner | null) => {
    const isInNoProject = node.state === 'ended' || node.isUnread
    if (isInNoProject) {
      node.children.forEach(child => visit(child, above))
      return
    }
    const repo = repoOf(node)
    const isOfAnotherRepo = above !== null && repo !== null && repo !== repoOf(above.node)
    if (above === null || (isCoordinator(node) && isOfAnotherRepo)) {
      const helperOf = helperBySession(node.delegates, node.host, terminals, node.children, n => n.children)
      const owner: Owner = { node, held: [node], helperOf }
      owners.push(owner)
      node.children.forEach(child => visit(child, owner))
      return
    }
    above.held.push(node)
    node.children.forEach(child => visit(child, above))
  }
  nodes.forEach(node => visit(node, null))

  return owners
}

const folderOf = (n: ScopedStatusNode): string | null => (n.project === null ? null : `${n.host} ${n.project}`)

/** The repository of each session: its own, or the one another session gives for the same folder on the same machine. */
function reposOf(nodes: readonly ScopedStatusNode[]): RepoOf {
  const byFolder = new Map(
    nodes.flatMap((n): [string, string][] => {
      const folder = folderOf(n)
      return n.repo !== null && folder !== null ? [[folder, n.repo]] : []
    }),
  )

  return n => n.repo ?? byFolder.get(folderOf(n) ?? '') ?? null
}

/** The steps under way that wait while their goal's session can do nothing: each but one a helper still works on. */
function stepsHaltedIn({ steps, delegates }: ScopedStatusNode): readonly string[] {
  const helped = new Set(delegates.filter(d => d.status === 'working').map(d => d.step))

  return steps.filter(s => s.state === 'under-way' && !helped.has(s.id)).map(s => s.id)
}

/** The ids of the steps of `owner`'s goal that a row of its page holds up. */
function heldStepsOf({ node, helperOf }: Owner, r: CardRow): readonly string[] {
  const stepOf = (helper: SummaryDelegate | undefined) => (helper?.step ? [helper.step] : [])
  if (r.is === 'agent') {
    const isOwn = r.agent.startedBy?.sessionKey === node.sessionKey
    const running = node.delegates.filter(d => d.status !== 'finished')
    return stepOf(helperOfAgent(r.agent, isOwn, running, helperOf))
  }
  if (r.row.sessionKey === node.sessionKey) return holdsUp(r.row) ? stepsHaltedIn(node) : (r.row.ask.steps ?? [])
  const helper = helperOf.get(r.row.sessionKey)
  const hasTimes = helper?.since !== undefined && helper.endedAt !== undefined
  const isAboutIt = hasTimes && isAboutWork({ since: helper.since ?? 0, endedAt: helper.endedAt ?? null }, r.row)

  return isAboutIt ? stepOf(helper) : []
}

const RANKS = { held: 0, stopping: 1, question: 2, task: 3, pr: 4, working: 5, quiet: 6 } as const

function rankOf(r: ProjectRow): number {
  if (r.is === 'agent' || holdsUp(r.row)) return RANKS.held
  if (isStopping(r.row)) return RANKS.stopping

  const { kind } = r.row.ask
  return kind === 'pr' ? RANKS.pr : kind === 'task' ? RANKS.task : RANKS.question
}

const atOf = (r: ProjectRow): number => (r.is === 'ask' ? r.row.ask.at : 0)
function goalRows(owner: Owner, agents: readonly BlockedAgent[], view: ScopedView): CardRow[] {
  const keys = new Set(owner.held.map(n => n.sessionKey))
  const compareAsks = compareAsksOwnFirst(owner.node.sessionKey)
  const settled = view.settled.asks.filter(r => keys.has(r.sessionKey))
  const asks = [...owner.held.flatMap(n => n.asks), ...settled]
  const inOrder = [...asks].sort((a, b) => Number(holdsUp(b)) - Number(holdsUp(a)) || compareAsks(a, b))

  return [
    ...agents.filter(a => keys.has(a.opens)).map(agent => ({ is: 'agent' as const, id: agent.id, agent })),
    ...inOrder.map(row => ({ is: 'ask' as const, id: scopedAskId(row), row })),
  ]
}

const segmentOf = (step: SummaryStep, holding: readonly ProjectRow[]): GoalSegment => {
  const isTaskOnly = holding.length > 0 && holding.every(r => r.is === 'ask' && r.row.ask.kind === 'task')

  return { state: step.state, tone: holding.length === 0 ? null : isTaskOnly ? 'tasks' : 'needsYou' }
}

/** What a line says when it shows `nodes` and some do not answer. It names each one, except `own`, whose name the line has. */
function unreadTextOf(
  own: ScopedStatusNode | null,
  nodes: readonly ScopedStatusNode[],
  unreadable: ReadonlySet<SessionKey>,
): string | null {
  const noteOf = (n: ScopedStatusNode) => {
    if (n.state === 'unreachable') return UNREAD_NOTES[0]
    return unreadable.has(n.sessionKey) ? UNREAD_NOTES[1] : null
  }
  const ownNote = own && noteOf(own)
  if (ownNote) return ownNote
  const texts = UNREAD_NOTES.flatMap(note => {
    const names = nodes.filter(n => noteOf(n) === note).map(n => sessionDisplayName(n.sessionName))
    return names.length > 0 ? [`${note}: ${names.join(', ')}`] : []
  })

  return texts.join(' · ') || null
}

/** What the shown order says of the form an item had, so it keeps that form while the person stays. */
const FORM = {
  openProject: (p: Pick<Project, 'id'>) => `open ${p.id}`,
  goal: (g: ProjectGoal) => `goal ${g.sessionKey}`,
  quiet: (g: ProjectGoal) => `quiet ${g.sessionKey}`,
  /** A row above the line that holds the others. */
  row: (r: ProjectRow) => `above ${r.id}`,
}

const projectNameOf = (repo: string): string => repo.split('/').pop() ?? repo
const ownerNameOf = (repo: string): string => repo.split('/').slice(0, -1).join('/')

type Shown = {
  /** The rows that show past the limit: one with an open reply, and each whose last press failed. */
  alwaysShown?: ReadonlySet<string>
  /** Whether the rows past the limit of a session's goal are open, so each stays where it is. */
  isMoreShown?: (sessionKey: string) => boolean
  /** Whether the person comes to the page with this draw, which sorts it afresh. */
  isOpening?: boolean
  /** Chooses the row to open, which shows past the limit, from each goal's shown rows and then those behind its line. */
  pick?: (rows: readonly ProjectRow[]) => string | null
}

/**
 * All sessions as projects, those that need the person first. Each project shows once, with the goals of
 * the sessions `ownersIn` gives it. `order` is what the last draw showed, empty at first.
 * What shows holds its order and its form until the person comes to the page again, as `keepsShownOrder` says.
 */
export function projectsPage(
  view: ScopedView,
  order: ShownOrder,
  { alwaysShown = new Set(), isMoreShown = () => false, isOpening = false, pick = () => null }: Shown = {},
): ProjectsPage {
  const { orderWith, inShownOrder } = keepsShownOrder(order, view, isOpening)
  const shownBefore = new Set(isOpening ? [] : order.map(p => p.id))
  const unreadable = new Set(view.degradedSources.flatMap(d => d.affectedSessionKeys))
  const nodes = view.status.nodes.flatMap(everyUnder)
  const agents = blockedAgentsOf(new Map(nodes.map(n => [n.sessionKey, n])), view.terminals)
  const repoOf = reposOf(nodes)

  const byProject = new Map<string, Owner[]>()
  for (const owner of ownersIn(view.status.nodes, view.terminals, repoOf)) {
    const repo = repoOf(owner.node)
    const id = repo === null ? `project ${owner.node.sessionKey}` : `project ${repo.toLowerCase()}`
    byProject.set(id, [...(byProject.get(id) ?? []), owner])
  }
  const repoNames = [...byProject.values()].flatMap(([first]) => (first ? [repoOf(first.node)] : []))
  const isNameShared = (name: string) =>
    repoNames.filter(repo => repo !== null && projectNameOf(repo).toLowerCase() === name.toLowerCase()).length > 1

  type Among = { hasSeveralGoals: boolean; hasSeveralSessions: boolean }
  type Split = Pick<ProjectGoal, 'rows' | 'more'>
  type Ranked = ProjectGoal & { rank: number; at: number; writtenAt: number; split: (picked: string) => Split }
  const goalOf = (owner: Owner, { hasSeveralGoals, hasSeveralSessions }: Among): Ranked => {
    const { node, held } = owner
    const stepNames = new Map(node.steps.filter(s => s.state !== 'done').map(s => [s.id, s.name]))
    const name = sessionDisplayName(node.sessionName)
    const holding = new Map<string, ProjectRow[]>()
    const listed = goalRows(owner, agents, view).map((r): ProjectRow => {
      const steps = heldStepsOf(owner, r).filter(id => stepNames.has(id))
      const isNamed = hasSeveralSessions && r.is === 'ask' && r.row.ask.kind === 'stop'
      const parts = [isNamed ? sessionDisplayName(r.row.sessionName) : null]
      const held = steps.length > 0 ? PROJECTS_COPY.holdsUp(steps.map(id => stepNames.get(id) ?? '')) : null
      const under = [...parts, held].filter(Boolean).join(' · ')
      const row = { ...r, under: under || null, holds: steps }
      if (isOpenRow(r)) steps.forEach(id => holding.set(id, [...(holding.get(id) ?? []), row]))
      return row
    })
    const sorted = inShownOrder(listed, r => r.id)
    const isLineOpen = isMoreShown(node.sessionKey)
    const split = (picked: string | null): Split => {
      const isAsked = (r: ProjectRow) => alwaysShown.has(r.id) || r.id === picked
      const isShown = (r: ProjectRow, i: number) => {
        const wasAbove = shownBefore.has(FORM.row(r))
        const isUnderOpenLine = isLineOpen && shownBefore.has(r.id)
        const showsPastLimit = !isLineOpen && (!isOpenRow(r) || isAsked(r))
        return wasAbove || (!isUnderOpenLine && (i < GOAL_ROWS_MAX || showsPastLimit))
      }
      return { rows: sorted.filter(isShown), more: sorted.filter((r, i) => !isShown(r, i)) }
    }
    const waiting = listed.filter(isOpenRow)
    const isWorking = held.some(n => n.isWorking)
    const helped = new Set(node.delegates.filter(d => d.status !== 'finished').map(d => d.step))
    const underWay = node.steps
      .filter(s => s.state === 'under-way' && !holding.has(s.id))
      .map(s => ({
        id: `under way ${node.sessionKey} ${s.id}`,
        step: s.id,
        name: s.name,
        isRunning: (s.isRunning ?? isWorking) || helped.has(s.id),
      }))
    const sentence = sessionSentence(node)
    const isSaidAbove = underWay.length > 0 || holding.size > 0 || sentence === node.goal
    const rank = Math.min(isWorking ? RANKS.working : RANKS.quiet, ...waiting.map(rankOf))

    return {
      sessionKey: node.sessionKey,
      name,
      origin: scopedRowOrigin(node.host, hasSeveralGoals ? node.shownAgent : null),
      unread: unreadTextOf(node, held, unreadable),
      goal: node.goal,
      sentence: isSaidAbove ? null : sentence,
      bar: barOf(node.steps.map(s => segmentOf(s, holding.get(s.id) ?? []))),
      left: [...stepNames].map(([id, stepName]) => ({ id, name: stepName })),
      ...split(null),
      split,
      underWay,
      isWorking,
      rank,
      at: Math.max(0, ...waiting.filter(r => rankOf(r) === rank).map(atOf)),
      writtenAt: Math.max(...held.map(n => n.writtenAt)),
    }
  }
  const byNeed = (a: Ranked, b: Ranked) => a.rank - b.rank || b.at - a.at || a.name.localeCompare(b.name)

  const projects = [...byProject].map(([id, owners]) => {
    const everyHeld = owners.flatMap(o => o.held)
    const among = {
      hasSeveralGoals: owners.length > 1,
      hasSeveralSessions: everyHeld.length > 1,
    }
    const goals = owners.map(o => goalOf(o, among)).sort(byNeed)
    const [first] = goals
    if (!first) throw new Error(`project ${id} has no session`)
    const repo = owners.map(o => repoOf(o.node)).find(r => r !== null) ?? null
    const name = repo === null ? first.name : projectNameOf(repo)
    const hasRows = (g: ProjectGoal) => g.rows.length > 0 || g.more.length > 0
    const isOpen = first.rank < RANKS.working || goals.some(hasRows) || shownBefore.has(FORM.openProject({ id }))
    const inPlace = inShownOrder(goals, g => g.sessionKey)
    const isQuiet = (g: Ranked) => {
      const wasOnShow = shownBefore.has(FORM.goal(g))
      const isStill = shownBefore.has(FORM.quiet(g)) || !g.isWorking
      return isOpen && among.hasSeveralGoals && !hasRows(g) && !wasOnShow && isStill
    }
    const latest = [...goals].sort((a, b) => Number(b.isWorking) - Number(a.isWorking) || b.writtenAt - a.writtenAt)[0]
    const does = owners.find(o => o.node.sessionKey === latest?.sessionKey)?.node
    const unread = among.hasSeveralGoals ? unreadTextOf(null, everyHeld, unreadable) : first.unread
    const idle = unread === null ? PROJECTS_COPY.idle : null
    const text = does && sessionSentence(does)

    return {
      id,
      name,
      owner: repo !== null && isNameShared(name) ? ownerNameOf(repo) : null,
      sessions: everyHeld.map(n => n.sessionKey),
      isOpen,
      goals: inPlace.filter(g => !isQuiet(g)),
      quiet: inPlace.filter(isQuiet),
      now: {
        isWorking: latest?.isWorking === true,
        text: text || (latest?.isWorking ? PROJECTS_COPY.working : idle),
        unread,
      },
      first,
    }
  })
  const sorted = inShownOrder(
    projects.sort((a, b) => byNeed(a.first, b.first) || a.name.localeCompare(b.name)),
    p => p.id,
  )
  const pickedId = pick(sorted.flatMap(p => p.goals.flatMap(g => [...g.rows, ...g.more])))
  const withPicked = (goals: Ranked[]) => goals.map(g => (pickedId === null ? g : { ...g, ...g.split(pickedId) }))
  const shown = sorted.map(p => ({ ...p, goals: withPicked(p.goals) }))

  return {
    projects: shown,
    pickedId,
    unreadSessions: view.unreadSessions,
    order: orderWith(
      shown.flatMap(p => [
        p.id,
        ...(p.isOpen ? [FORM.openProject(p), ...p.goals.map(FORM.goal), ...p.quiet.map(FORM.quiet)] : []),
        ...[...p.goals, ...p.quiet].flatMap(g => [
          g.sessionKey,
          ...[...g.rows, ...g.more].map(r => r.id),
          ...g.rows.map(FORM.row),
        ]),
      ]),
    ),
  }
}
