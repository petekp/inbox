import {
  PROJECTS_COPY,
  stepsLeftText,
  type Project,
  type ProjectGoal,
  type ProjectRow,
} from '../../core/view/projects-page'
import { summaryAgeAt } from '../../core/view/feedback'
import { isOpenRow } from '../../core/view/scoped-cards'
import { button, type Block, type Button, type TreeStroke } from './blocks'
import { addReplyTarget } from './draw-ask-groups'
import { blockedAgentBlock } from './draw-blocked-agent'
import { askRowBlock } from './draw-scoped-ask'
import type { PageRows } from './draw-scoped-rows'
import { scopedSettledBlock } from './draw-scoped-settled'
import type { WorkBlock } from './project-block'

export const mutedLine = (id: string, text: string): Block => ({
  kind: 'note',
  id,
  text,
  tone: 'muted',
  isHead: false,
  isAtEdge: true,
  isStrong: false,
  depth: 0,
})

/** A block of the page before the selection is known. `stop` says what the cursor stops on: a row, a line that opens, or null for neither. */
type ProjectItem = { id: string; stop: 'row' | 'line' | null; block: (o: PageRows) => Block }

const toggleOf = (id: string, label: string): Button =>
  button(id, label, 'quiet', { is: 'view', change: { toggleFold: id } })

const still = (block: Block): ProjectItem => ({ id: block.id, stop: null, block: () => block })

const foldItem = (id: string, text: string, isOpen: boolean): ProjectItem =>
  still({ kind: 'fold', id, depth: 0, text, isOpen, change: { toggleFold: id } })

type Work = Pick<WorkBlock, 'id' | 'isWorking' | 'text'> & Partial<WorkBlock>

export const workBlock = (work: Work): WorkBlock => ({
  kind: 'work',
  isProject: false,
  depth: 0,
  tree: [],
  name: null,
  aside: null,
  opens: null,
  toggle: null,
  isUnfolded: false,
  isLink: false,
  isSelected: false,
  ...work,
})

function workItem(work: Work): ProjectItem {
  const block = workBlock(work)
  const isPressable = block.opens !== null || block.toggle !== null

  return {
    id: block.id,
    stop: isPressable ? 'line' : null,
    block: o => ({ ...block, isSelected: isPressable && block.id === o.ui.selectedKey }),
  }
}

/** The session a goal belongs to, under that goal, which opens its page. The goal's line and rows already say the rest. */
const goalSessionItem = (g: ProjectGoal): ProjectItem =>
  workItem({
    id: `session ${g.sessionKey}`,
    isLink: true,
    isWorking: g.isWorking,
    name: g.name,
    text: '',
    opens: g.sessionKey,
  })

/** The muted text after a name: what tells it apart, then why what it says can be out of date. */
const asideOf = (apart: string | null, unread: string | null): string | null =>
  [apart, unread].filter(Boolean).join(' · ') || null

/** The words `asideOf` gave before a session it named could be read again, or undefined when they still hold. */
const roomOf = (apart: string | null, unreadRoom: string | undefined): string | undefined =>
  unreadRoom === undefined ? undefined : (asideOf(apart, unreadRoom) ?? undefined)

/** What a goal's session does, where neither the goal nor its rows say it. */
const doesOf = ({ isWorking, unread, unreadRoom }: ProjectGoal): string => {
  if (isWorking) return PROJECTS_COPY.working

  return (unreadRoom ?? unread) === null ? PROJECTS_COPY.idle : ''
}

/**
 * A session with nothing for the person, which opens its page. Among a project's goals it is a link. `at` nests it under
 * a project on one line.
 */
const sessionItem = (g: ProjectGoal, at?: { depth: number; tree: TreeStroke[] }): ProjectItem =>
  workItem({
    ...at,
    isLink: at === undefined,
    id: `session ${g.sessionKey}`,
    isWorking: g.isWorking,
    name: g.name,
    aside: asideOf(g.origin, g.unread),
    asideRoom: roomOf(g.origin, g.unreadRoom),
    text: g.sentence ?? g.goal ?? doesOf(g),
    opens: g.sessionKey,
  })

function rowBlock(r: ProjectRow, g: ProjectGoal, isGoalNamed: boolean, o: PageRows): Block {
  const { under } = r
  if (r.is === 'agent') return { ...blockedAgentBlock(r.agent, g.sessionKey, under, o), isTitleWhole: true }
  const { row } = r
  if (row.settled) return scopedSettledBlock(row, row.settled, o, under === null ? {} : { source: under })
  const entry = o.lookup(row.sessionKey)
  addReplyTarget(o.replyTargets, row, entry)

  const isOwn = row.sessionKey === g.sessionKey
  const block = askRowBlock(row, {
    ui: o.ui,
    isSelected: r.id === o.ui.selectedKey,
    actions: o.actions,
    entry,
    opens: row.sessionKey,
    age: o.clock.ageOf(summaryAgeAt(row.ask)),
    card: { source: under, isOwn, isNamedAbove: isOwn && isGoalNamed },
    context: null,
  })

  return { ...block, isTitleWhole: true }
}

/** `isGoalNamed`: whether the page names the goal's session above its rows, or shows no other session with them. */
const rowItem = (r: ProjectRow, g: ProjectGoal, isGoalNamed: boolean): ProjectItem => ({
  id: r.id,
  stop: isOpenRow(r) ? 'row' : null,
  block: o => rowBlock(r, g, isGoalNamed, o),
})

/** The fold over the rows past the limit of a session's goal. */
export const moreFoldId = (sessionKey: string): string => `more ${sessionKey}`

function goalItems(
  g: ProjectGoal,
  { isOnlyOne, isNamedByProject }: { isOnlyOne: boolean; isNamedByProject: boolean },
  folds: ReadonlySet<string>,
): ProjectItem[] {
  const leftId = `left ${g.sessionKey}`
  const moreId = moreFoldId(g.sessionKey)
  const isMoreShown = folds.has(moreId)
  const stepsLeft = stepsLeftText(g, isMoreShown)
  const unfolds = stepsLeft !== null || !isOnlyOne
  const isNamed = !isOnlyOne || (g.unreadRoom ?? g.unread) !== null
  const text = g.goal ?? g.sentence ?? (isNamed ? g.name : null)
  const isGoalNamed = isNamedByProject || text === g.name
  const isSentenceApart = g.goal !== null && g.sentence !== null
  const holdsNothing = text === null && g.rows.length === 0 && g.more.length === 0 && g.underWay.length === 0
  const does = holdsNothing ? doesOf(g) : g.sentence

  return [
    ...(text === null
      ? []
      : [
          still({
            kind: 'goal',
            id: `goal ${g.sessionKey}`,
            text,
            origin: asideOf(g.origin, g.unread),
            originRoom: roomOf(g.origin, g.unreadRoom),
            bar: g.bar,
            toggle: unfolds ? toggleOf(leftId, text) : null,
          }),
        ]),
    ...(folds.has(leftId) && stepsLeft !== null
      ? [
          still({
            kind: 'note',
            id: leftId,
            text: stepsLeft,
            tone: 'muted',
            isHead: false,
            isAtEdge: true,
            isStrong: false,
            depth: 0,
          }),
        ]
      : []),
    ...(folds.has(leftId) && !isOnlyOne ? [goalSessionItem(g)] : []),
    ...g.rows.map(r => rowItem(r, g, isGoalNamed)),
    ...(g.more.length > 0
      ? [foldItem(moreId, PROJECTS_COPY.more(g.more.filter(isOpenRow).length, g.more.length), isMoreShown)]
      : []),
    ...(isMoreShown ? g.more.map(r => rowItem(r, g, isGoalNamed)) : []),
    ...g.underWay.map(step => workItem({ id: step.id, isWorking: step.isRunning, text: step.name })),
    ...((isSentenceApart || holdsNothing) && does !== null
      ? [workItem({ id: `does ${g.sessionKey}`, isWorking: g.isWorking, text: does })]
      : []),
  ]
}

/** A project with nothing for the person, on one line. One with several sessions shows them under it. */
function quietItems(p: Project, folds: ReadonlySet<string>): ProjectItem[] {
  const foldId = `sessions ${p.id}`
  const [first, ...others] = p.goals
  const hasSeveral = others.length > 0
  const isUnfolded = hasSeveral && folds.has(foldId)

  return [
    workItem({
      id: p.id,
      isProject: true,
      isWorking: p.now.isWorking,
      name: p.name,
      aside: asideOf(p.owner, p.now.unread),
      asideRoom: roomOf(p.owner, p.now.unreadRoom),
      text: p.now.text ?? '',
      opens: hasSeveral ? null : (first?.sessionKey ?? null),
      toggle: hasSeveral ? toggleOf(foldId, p.name) : null,
      isUnfolded,
      tree: isUnfolded ? [{ depth: 0, is: 'down' }] : [],
    }),
    ...(isUnfolded
      ? p.goals.map((g, i) =>
          sessionItem(g, { depth: 1, tree: [{ depth: 0, is: i === p.goals.length - 1 ? 'last' : 'mid' }] }),
        )
      : []),
  ]
}

function projectItems(p: Project, folds: ReadonlySet<string>): ProjectItem[] {
  if (!p.isOpen) return quietItems(p, folds)
  const sessions = [...p.goals, ...p.quiet]
  const only = sessions.length === 1 ? sessions[0] : undefined
  const quietId = `quiet ${p.id}`
  const isQuietShown = folds.has(quietId)

  const isNamedByProject = (g: ProjectGoal) => p.sessions.length === 1 || p.name === g.name

  return [
    still({ kind: 'project', id: p.id, name: p.name, owner: p.owner, opens: only?.sessionKey ?? null }),
    ...p.goals.flatMap(g =>
      goalItems(g, { isOnlyOne: only !== undefined, isNamedByProject: isNamedByProject(g) }, folds),
    ),
    ...(p.quiet.length > 0 ? [foldItem(quietId, PROJECTS_COPY.quiet(p.quiet.length), isQuietShown)] : []),
    ...(isQuietShown ? p.quiet.map(g => sessionItem(g)) : []),
  ]
}

/** Every block of the projects, in the order drawn. `folds` are the ids of the folds the person has open. */
export const projectsItems = (projects: readonly Project[], folds: ReadonlySet<string>): ProjectItem[] =>
  projects.flatMap(p => projectItems(p, folds))
