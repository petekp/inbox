import type { Item, Milestone, SessionStatus, Subject } from '../../types'
import { isSetByAgent } from '../domain/status-agent-plan'
import { workSeenAt } from '../domain/status-children'
import { isOpen as isOpenStatus } from '../domain/status-limits'
import type { GoalBar } from './goal-bar'
import type { GoalResultView } from './goal-result-view'
import { heldToneOf, IDLE_MARK, SUBJECT_MARKS } from './help'
import type { StatusTone } from './help'
import type { StatusRow } from './status-page'
import { isWorkRunningFor, withStatusOfWork } from './status-milestone-mark'
import { askRows, namedList, textBeyondName } from './status-page-parts'
import { milestonePath, namesOnlyMilestoneUnderWay } from './status-path'
import type { PathLine, PathPlace, PathStep } from './status-path'
import { servingWork } from './work-index'
import type { ServingWork } from './work-index'

/** A milestone under the goal, in the goal's path. Its name draws bold until the milestone is done or dropped. */
export type MilestoneRow = {
  /** The milestone's id, also while `subject` is drawn in its place. */
  id: string
  mark: string
  tone: StatusTone
  name: string
  place: PathPlace
  line: PathLine
  /** Whether the "Later" label and its rule draw above it. */
  startsLater: boolean
  /** Whether its name draws bold: it is under way or still to come, and not done or dropped. */
  isBold: boolean
  /** Whether its name draws muted: it waits under Later, or is done or dropped. */
  isMuted: boolean
  /** Where it stands. Null when it says nothing. */
  text: string | null
  /** The plan a change replaced, while the person has not seen it. */
  was: string | null
  /**
   * The work under the milestone, with its own ask first. An ask linked only through finished work goes to the
   * first open milestone that work serves. A question takes precedence over a task on the same row.
   */
  rows: StatusRow[]
  /**
   * The subject drawn in its place, as `subjectInPlaceOf` finds it, or null. Its id, mark, name, text and was are then
   * the subject's, its rows are the subject's ask row and children, and a look draws the rest of the subject's row on it and
   * counts the subject seen while it shows. `statusPage` fills it.
   */
  subject: (StatusRow & { kind: 'subject' }) | null
}

/** Whether work on the milestone runs now, as its mark says. */
export const isMilestoneRunning = (m: Pick<MilestoneRow, 'mark'>): boolean => m.mark === SUBJECT_MARKS.working.mark

/** The goal and where the work stands against it. */
export type GoalBlock = {
  /** The section's heading: `GOAL_HEADING`, or "Goal met". */
  label: string
  /** The heading's mark, in the mark column with the label in its tone: ✓ in the done tone once the goal is met. */
  mark: { mark: string; tone: StatusTone } | null
  text: string
  isMet: boolean
  /** The goal this one replaced, while the person has not seen it. */
  was: string | null
  /**
   * What the session works on now, as "Now: " and the head's description, drawn under the goal's text and before its was line.
   * Null when it only names the milestone that reads "now", or only repeats a working subject's row in the goal.
   */
  now: string | null
  /**
   * The line that names a met goal's milestones, as "Release pass run, PRs merged", in place of the fold of finished work
   * once the person has seen each of them done and all their finished work. `statusPage` fills it.
   */
  milestonesLine: string | null
  /** The progress bar on the line under the goal's text, or null while the goal has no milestones. `statusPage` fills it. */
  bar: GoalBar | null
  /** What a met goal made, under the bar, or null when there is nothing to open. `undrawableView` fills it. */
  result: GoalResultView | null
  milestones: MilestoneRow[]
}

/** A line under the goal's text: where the work stands now, or the goal this one replaced. */
export type GoalNote = { kind: 'now' | 'was'; text: string }

/** The lines under the goal's text, in the order every look draws them: the Now line, then the goal before it, last. */
export const goalNotes = (g: GoalBlock | null): GoalNote[] => [
  ...(g?.now ? [{ kind: 'now' as const, text: g.now }] : []),
  ...(g?.was ? [{ kind: 'was' as const, text: g.was }] : []),
]

/** The goal's parts of the Status page. */
export type GoalParts = {
  goal: GoalBlock | null
  /** Whether Undo can bring back the goal the person removed. */
  canRestoreGoal: boolean
}

/** The heading of the goal's section while no goal is met: the same with a goal or without one. */
export const GOAL_HEADING = 'Goal'
/** The dim line under the goal's heading while no goal is set. */
export const NO_GOAL_TEXT = "No goal yet. The inbox sets one when the work shows where it's headed."

const MET_LABEL = 'Goal met'

/** The line that names a met goal's milestones, or null with no milestone or while one is not done, such as a dropped one. */
export function metMilestonesLine(milestones: readonly MilestoneRow[]): string | null {
  const isEveryDone = milestones.length > 0 && milestones.every(m => m.place === 'done')

  return isEveryDone ? namedList(milestones.map(m => m.name)) : null
}

/**
 * The open ask that hangs under work that `holds` hold up: the oldest question while one is open, else the oldest task.
 * Its kind matches the tone of the work's mark.
 */
export function askSettingMark(holds: readonly Item[]): { id: string; kind: Item['kind'] } | null {
  const oldestFirst = [...holds].sort((i, j) => (i.at ?? -Infinity) - (j.at ?? -Infinity))
  const setter = oldestFirst.find(i => i.kind === 'question') ?? oldestFirst[0]

  return setter ? { id: setter.id, kind: setter.kind } : null
}

/** The open asks linked to `id`, a subject or a milestone. */
export const asksLinkedTo = (
  items: readonly Item[],
  links: Readonly<Record<string, readonly string[]>>,
  id: string,
): Item[] => items.filter(i => links[i.id]?.includes(id))

/**
 * Where an open milestone stands when the Status call has not said, while open work serves it: how many of the subjects
 * that serve it are done, as "1 of 3 done". Null otherwise.
 */
function workCountText(m: Milestone, serving: readonly Subject[]): string | null {
  const work = serving.filter(s => s.status !== 'dropped')
  const done = work.filter(s => s.status === 'done').length
  const isUnsaid = isOpenStatus(m) && m.text.trim() === '' && done < work.length

  return isUnsaid ? `${done} of ${work.length} done` : null
}

/** Whether one of `links` is milestone `id`, or a subject that serves it. */
export const reachesMilestone = (o: SessionStatus, links: readonly string[], id: string): boolean =>
  links.some(link => link === id || o.serves[link] === id)

export function heldWorkOf(o: SessionStatus | null, askId: string): (Subject | Milestone)[] {
  const links = o?.askSubjects[askId]
  if (!o || !links?.length) return []
  const milestones = o.goal && !o.goal.isAwaitingMilestones ? o.milestones.filter(isOpenStatus) : []
  const direct = links.flatMap(id => [
    ...o.subjects.filter(s => s.id === id && s.into === null && isOpenStatus(s)),
    ...milestones.filter(m => m.id === id),
  ])
  if (direct.length) return direct
  const owner = milestones.find(m => links.some(id => o.serves[id] === m.id))
  return owner ? [owner] : []
}

function milestoneRow(
  step: PathStep,
  o: SessionStatus,
  items: readonly Item[],
  heldWork: ReadonlyMap<string, (Subject | Milestone)[]>,
  isTurnRunning: boolean,
  work: ServingWork,
): MilestoneRow {
  const m = step.milestone
  const serving = work.get(m.id) ?? []
  const isOpen = isOpenStatus(m)
  const openServing = new Set(serving.filter(isOpenStatus).map(s => s.id))
  // Any open ask linked to the milestone or its (even finished) serving work holds the milestone's tone;
  // `ownHolds` below uses `heldWork` so the actionable ask row itself renders once on its resolved owner.
  const holds = items.filter(i => reachesMilestone(o, o.askSubjects[i.id] ?? [], m.id))
  const isHeld = isOpen && holds.length > 0
  const ownHolds = holds.filter(i => {
    const owners = heldWork.get(i.id) ?? []
    return owners.some(work => work.id === m.id) && !owners.some(work => openServing.has(work.id))
  })
  const lastChangeAt = Math.max(m.changedAt, m.madeNextAt ?? -Infinity)
  const isIdle = m.status === 'working' && !isWorkRunningFor(m, o, items, isTurnRunning, work)
  const isChanged = o.lastLookAt !== null && lastChangeAt > o.lastLookAt && lastChangeAt > (o.goal?.setAt ?? 0)

  return {
    id: m.id,
    ...(isIdle ? IDLE_MARK : SUBJECT_MARKS[m.status]),
    ...(isHeld ? { tone: heldToneOf(holds.map(i => i.kind)) } : {}),
    name: m.name,
    place: step.place,
    line: step.line,
    startsLater: step.startsLater,
    isBold: isOpen,
    isMuted: step.place === 'later' || step.place === 'dropped' || step.place === 'done',
    text: textBeyondName(m.name, m.text) ?? workCountText(m, serving),
    was: isChanged ? m.was : null,
    rows: isHeld ? askRows(m.id, askSettingMark(ownHolds), items, 1, null) : [],
    subject: null,
  }
}

/**
 * The goal block with its Now line and its milestones in path order, from the saved Status and the open asks. A
 * milestone's mark and place follow its open work, as `withStatusOfWork` says.
 */
export function goalPage(o: SessionStatus | null, items: readonly Item[], isTurnRunning: boolean): GoalParts {
  const g = o?.goal ?? null
  if (o === null || g === null) return { goal: null, canRestoreGoal: o?.goalRemoved != null }
  const isWasShown = g.was !== null && (o.lastLookAt === null || g.setAt > o.lastLookAt)
  const work = servingWork(o)
  const drawn = o.milestones.map(m => withStatusOfWork(m, o, work))
  const kept = drawn.filter(m => m.status !== 'dropped')
  const isDropUnseen = (m: Milestone) => {
    const seenAt = workSeenAt(o, m.id)
    return seenAt !== null && m.changedAt > seenAt
  }
  const shown = drawn.filter(m => m.status !== 'dropped' || isDropUnseen(m))
  const isMet = g.metAt !== null
  const head = o.head
  const nowText = head ? head.description || head.title : null
  const isNowSaid = nowText !== null && namesOnlyMilestoneUnderWay(nowText, g.isAwaitingMilestones ? [] : kept)
  const heldWork = new Map(items.map(i => [i.id, heldWorkOf(o, i.id)]))
  const milestones = g.isAwaitingMilestones
    ? []
    : milestonePath(shown, isSetByAgent(o)).map(step => milestoneRow(step, o, items, heldWork, isTurnRunning, work))

  return {
    goal: {
      label: isMet ? MET_LABEL : GOAL_HEADING,
      mark: isMet ? { mark: SUBJECT_MARKS.done.mark, tone: 'success' } : null,
      text: g.text,
      isMet,
      was: isWasShown ? g.was : null,
      // A met goal's head draws in its own section, since the work no longer serves the goal.
      now: nowText !== null && !isNowSaid && !isMet ? `Now: ${nowText}` : null,
      milestonesLine: null,
      bar: null,
      result: null,
      milestones,
    },
    canRestoreGoal: false,
  }
}
