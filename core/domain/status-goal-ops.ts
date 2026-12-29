import type { GoalRefusal, Milestone, SessionStatus, StatusGoal, Subject } from '../../types'
import type { Op } from './status'
import { editedPlanGoal, hasAgentPlan, isAgentsChange } from './status-agent-plan'
import {
  advancesMetGoal,
  goalRefusal,
  goalRevision,
  hasOnlyIdleWork,
  hasWorkForGoal,
  isGoalMet,
  withPlacedWork,
} from './status-goal-gate'
import { forgetSeenWas, withHeldMilestonesOpen, withWorkDoneMilestones, withoutLinksTo } from './status-milestone-work'
import {
  clipWords,
  DESCRIPTION_KEPT,
  hasSameWords,
  isOpen,
  MILESTONES_MAX,
  MILESTONES_MIN,
  NAME_KEPT,
  nameKey,
  namesOtherVersion,
  NL,
  REMOVED_KEPT,
  stems,
  TEXT_KEPT,
} from './status-limits'
import { withFinishedKept, writeStillNeeds } from './status-steps'
import { linksWith, withWorkLinks, withWorkMoved } from './status-work-links'

/** The share of a GOAL line's words, as stems, that a goal must hold for the line to restate it. */
const RESTATED_SHARE = 0.8

/**
 * Whether a GOAL line's text restates `goal`, a goal's text or a removed goal's key: most of its words are the goal's
 * once cut to their stems, and it names no number the goal does not, since another version is another goal.
 */
export function restatesGoal(text: string, goal: string): boolean {
  const own = [...stems(text)]
  const theirs = stems(goal)
  const shared = own.filter(w => theirs.has(w)).length
  const hasNewNumber = own.some(w => /\d/.test(w) && !theirs.has(w))

  return own.length > 0 && !hasNewNumber && shared >= RESTATED_SHARE * own.length
}

/**
 * Whether a GOAL line's milestones are the current goal's, by name key. A goal that waits for its milestones still holds
 * the milestones of the goal before it, so it has none to compare.
 */
function hasGoalMilestones(o: SessionStatus, written: readonly { name: string }[]): boolean {
  if (o.goal === null || o.goal.isAwaitingMilestones) return false
  const keys = (names: string[]) => names.map(nameKey).sort().join(NL)
  const kept = o.milestones.filter(m => m.status !== 'dropped').map(m => m.name)

  return kept.length > 0 && keys(kept) === keys(written.map(m => m.name))
}

/** The milestone a line names: by its id, or by the name of a milestone that is not dropped. */
export function findMilestone(o: SessionStatus, ref: string): Milestone | null {
  const key = nameKey(clipWords(ref, NAME_KEPT))

  return (
    o.milestones.find(m => m.id === ref) ??
    o.milestones.find(m => m.status !== 'dropped' && nameKey(m.name) === key) ??
    null
  )
}

/** The milestone a SERVES or LINK line may link to: one `findMilestone` finds that is not dropped. */
export function linkableMilestone(o: SessionStatus, ref: string): Milestone | null {
  const m = findMilestone(o, ref)

  return m && m.status !== 'dropped' ? m : null
}

/**
 * Moves a milestone as SET, DONE, DROP or WAS does a subject, under the same hold: a rewording keeps its text and time.
 * A DROP passes the subjects, asks and PRs linked to the milestone to its INTO milestone, and with none unlinks them.
 */
export function moveMilestone(
  o: SessionStatus,
  m: Milestone,
  op: Extract<Op, { kind: 'set' | 'done' | 'drop' | 'was' }>,
  now: number,
): void {
  if (op.kind === 'set') {
    const isReworded = m.status === op.status && hasSameWords(m.text, op.text)
    if (isReworded) return
    m.status = op.status
    m.text = clipWords(op.text, TEXT_KEPT)
    m.closedAt = null
    delete m.stillNeeds
  } else if (op.kind === 'done') {
    const isNeedChanged = writeStillNeeds(m, op.stillNeeds)
    const wasDone = m.status === 'done'
    if (wasDone && !isNeedChanged) return
    m.status = 'done'
    if (op.text) m.text = clipWords(op.text, TEXT_KEPT)
    if (!wasDone) m.closedAt = now
  } else if (op.kind === 'drop') {
    const target = op.into ? linkableMilestone(o, op.into) : null
    m.status = 'dropped'
    m.text = clipWords(op.why, TEXT_KEPT)
    m.closedAt = now
    delete m.stillNeeds
    const into = target && target.id !== m.id ? target.id : null
    for (const [id, to] of Object.entries(o.serves)) {
      if (to !== m.id) continue
      if (into) o.serves[id] = into
      else delete o.serves[id]
    }
    Object.assign(o, withWorkMoved(o, m.id, into))
  } else {
    forgetSeenWas(m, o.lastLookAt)
    m.was = op.text
    m.changedAt = now
    return
  }
  forgetSeenWas(m, o.lastLookAt)
  m.changedAt = now
}

/**
 * A MILESTONE line for a milestone the goal holds moves it, and one with no text keeps the text it has. One for another
 * milestone adds it, unless the agent set the milestones. Nor does a line make a change only the agent may make.
 */
function addMilestone(o: SessionStatus, op: Extract<Op, { kind: 'milestone' }>, now: number): SessionStatus {
  const known = findMilestone(o, op.name)
  if (known) {
    const text = op.text || known.text
    const kind = op.status === 'done' ? 'done' : op.status === 'dropped' ? 'drop' : 'set'
    if (isAgentsChange(o, known, kind)) return o
    if (op.status === 'done' || op.status === 'dropped')
      moveMilestone(
        o,
        known,
        op.status === 'done'
          ? { kind: 'done', ref: known.id, text, ...(known.stillNeeds ? { stillNeeds: known.stillNeeds } : {}) }
          : { kind: 'drop', ref: known.id, why: text, into: null },
        now,
      )
    else moveMilestone(o, known, { kind: 'set', ref: known.id, status: op.status, text }, now)
    return o
  }
  const isFull =
    !o.goal!.isAwaitingMilestones && o.milestones.filter(m => m.status !== 'dropped').length >= MILESTONES_MAX
  if (isFull || hasAgentPlan(o)) return o
  const m: Milestone = {
    id: `m${o.nextMilestoneId}`,
    name: clipWords(op.name, NAME_KEPT),
    status: op.status,
    text: clipWords(op.text, TEXT_KEPT),
    was: null,
    changedAt: now,
    closedAt: op.status === 'done' || op.status === 'dropped' ? now : null,
  }

  return { ...o, nextMilestoneId: o.nextMilestoneId + 1, milestones: [...o.milestones, m] }
}

/**
 * The goal with the queued milestone `ref` names moved ahead of every other queued one, so the page reads it as next. A
 * NEXT that names no queued milestone, or the one already next, changes nothing, and so does any while the agent's own
 * order stands.
 */
export function withNextMilestone(o: SessionStatus, ref: string, now: number): SessionStatus {
  const m = o.goal && !hasAgentPlan(o) ? findMilestone(o, ref) : null
  const first = o.milestones.findIndex(x => x.status === 'queued')
  if (!m || m.status !== 'queued' || o.milestones[first] === m) return o
  const rest = o.milestones.filter(x => x !== m)
  const moved = { ...m }
  forgetSeenWas(moved, o.lastLookAt)
  moved.madeNextAt = now

  return { ...o, milestones: [...rest.slice(0, first), moved, ...rest.slice(first)] }
}

/**
 * The answer with each GOAL line that restates a goal just set, from a call that read that goal, read as MILESTONE
 * lines for its milestones. The call meant them as the goal's milestones, and the goal stays as the person typed it.
 */
export function withRestatedGoalAsMilestones(o: SessionStatus | null, ops: Op[], readSetAt: number | null): Op[] {
  const g = o?.goal
  const isReadJustSet = g != null && g.isAwaitingMilestones && readSetAt === g.setAt
  if (!isReadJustSet) return ops

  return ops.flatMap(op =>
    op.kind === 'goal' && restatesGoal(clipWords(op.text, DESCRIPTION_KEPT), g.text)
      ? op.milestones.map(m => ({ kind: 'milestone' as const, status: m.status, name: m.name, text: m.text }))
      : [op],
  )
}

/**
 * The goal a GOAL line sets, with its milestones as it wrote them, each with where it stands when the line gives it.
 * Each open milestone of the goal before it that the line names again with an open status carries on into the new one
 * of that name: its open subjects, asks and PRs stay linked to it. A line that revises the goal, as `goalRevision` says,
 * also carries a done milestone it names again, and one it names again as done, with every subject linked to it, so
 * finished work stays under its milestone. While a carried milestone's status is the same and the line gives it no
 * text, it keeps where it stands and when it closed. Every other link goes. A revision judged each milestone it carries
 * after the answer's subject lines, so one it carries as open is kept open at `now`: work closed by then does not close
 * it. A new goal's milestones close as `withWorkDoneMilestones` says.
 */
function inferredGoal(
  o: SessionStatus,
  text: string,
  named: readonly { name: string; status: Milestone['status']; text: string }[],
  now: number,
  isRevision: boolean,
): SessionStatus {
  const isCarriedFrom = (m: Pick<Milestone, 'status'>) => (isRevision ? m.status !== 'dropped' : isOpen(m))
  const earlier = (name: string) => o.milestones.find(m => isCarriedFrom(m) && nameKey(m.name) === nameKey(name))
  const carried = new Map<string, string>()
  const milestones: Milestone[] = named.map((m, n) => {
    const id = `m${o.nextMilestoneId + n}`
    const was = isCarriedFrom(m) ? earlier(m.name) : undefined
    const isSame = was !== undefined && was.status === m.status
    const isKeptOpen = isRevision && was !== undefined && isOpen(m)
    if (was) carried.set(was.id, id)
    return {
      id,
      name: m.name,
      status: m.status,
      text: m.text || (isSame ? was.text : ''),
      was: null,
      changedAt: now,
      closedAt: isOpen(m) ? null : isSame ? was.closedAt : now,
      ...(isKeptOpen ? { keptOpenAt: now } : {}),
      ...(isSame && was.stillNeeds ? { stillNeeds: was.stillNeeds } : {}),
    }
  })
  const goal: StatusGoal = {
    text,
    setAt: now,
    metAt: null,
    was: o.goal?.text ?? null,
    isAwaitingMilestones: false,
    source: 'inferred',
  }
  const serves = o.subjects.flatMap(s => {
    const to = isRevision || isOpen(s) ? carried.get(o.serves[s.id] ?? '') : undefined
    return to ? [[s.id, to] as const] : []
  })

  return withoutLinksTo(
    {
      ...withFinishedKept(o),
      goal,
      goalRemoved: null,
      goalRefused: null,
      milestones,
      nextMilestoneId: o.nextMilestoneId + milestones.length,
      serves: Object.fromEntries(serves),
      ...withWorkLinks(o, ids => ids.map(id => carried.get(id) ?? id)),
    },
    milestones,
  )
}

/**
 * Whether a GOAL line names the goal `o` holds: its text restates the goal's, or it lists the milestones `held` holds,
 * by name and with dropped ones left out.
 */
function namesGoal(o: SessionStatus, op: Extract<Op, { kind: 'goal' }>, held: SessionStatus = o): boolean {
  const milestones = op.milestones
    .slice(0, MILESTONES_MAX)
    .flatMap(m => (m.status === 'dropped' ? [] : [{ name: clipWords(m.name, NAME_KEPT) }]))

  return (
    o.goal !== null &&
    (restatesGoal(clipWords(op.text, DESCRIPTION_KEPT), o.goal.text) || hasGoalMilestones(held, milestones))
  )
}

/**
 * Why a GOAL line may not set the goal as `o` stands, or null when it may, apart from the gate `goalRefusal` keeps. A
 * line that revises the goal needs no work outside it, since the goal's own open work moves to it, and it restates the
 * goal's milestones only when it names those the answer found. Nor does a goal after a met one with a milestone still
 * to come, which may be the next outcome the finished work leads to, such as shipping it, before that work starts.
 */
function goalLineRefusal(
  o: SessionStatus,
  op: Extract<Op, { kind: 'goal' }>,
  revisedFrom: SessionStatus | null,
): GoalRefusal['why'] | null {
  const text = clipWords(op.text, DESCRIPTION_KEPT)
  const g = o.goal
  const kept = op.milestones
    .slice(0, MILESTONES_MAX)
    .map(m => ({ name: clipWords(m.name, NAME_KEPT), status: m.status }))
  const isAdvanced = isGoalMet(o) && g !== null && advancesMetGoal(g, o.milestones, text, kept)
  const isCurrent = namesGoal(o, op, revisedFrom ?? o) && !isAdvanced
  const isPrevious = g?.was != null && restatesGoal(text, g.was)
  const isRemoved = o.removedGoals.some(key => restatesGoal(text, key))
  if (op.milestones.length < MILESTONES_MIN) return 'few-milestones'
  if (isCurrent || isPrevious || isRemoved) return 'restates'

  const isNextAfterMet = isGoalMet(o) && op.milestones.some(m => m.status !== 'done' && m.status !== 'dropped')

  return revisedFrom !== null || isNextAfterMet || hasWorkForGoal(o) ? null : 'no-work'
}

/**
 * Applies a GOAL, RETIRE, MILESTONE or SERVES line. A GOAL line sets the goal when `goalRefusal` allows it and
 * `hasWorkForGoal` holds, or when it revises the goal as `goalRevision` says, with `servesLines` the answer's SERVES
 * lines. A revision that leaves open work with no place is refused with that work. It also needs `MILESTONES_MIN` milestones, and restates neither the goal, in its
 * words or its milestones, nor the goal it replaced, nor a removed one. RETIRE clears the goal when `goalRefusal` allows it, so
 * never a goal the same answer set. The gate reads the milestones as the answer's subject lines close them, so a GOAL
 * may follow the DONE that finishes the goal's last work, but not a DONE for a milestone an open ask in `askIds` or an
 * open PR in `prRefs` holds up. Last, a GOAL that sets a new goal is refused when `hasOnlyIdleWork` holds. A refused
 * line is saved for the next call to read. Milestones and links need a goal. A SERVES line whose subject names another
 * version than its milestone, as "2.6 beta" under "2.5 published", links the subject under none: another version's work
 * is never part of the outcome.
 */
export function applyGoalOp(
  o: SessionStatus,
  op: Extract<Op, { kind: 'goal' | 'retire' | 'milestone' | 'serves' }>,
  now: number,
  findSubject: (ref: string) => Subject | null,
  askIds: ReadonlySet<string>,
  start: SessionStatus = o,
  servesLines: readonly Extract<Op, { kind: 'serves' }>[] = [],
  linkLines: readonly Extract<Op, { kind: 'link' }>[] = [],
  prRefs: ReadonlySet<string> = new Set(),
  hasChoice = false,
): SessionStatus {
  if (op.kind === 'goal' || op.kind === 'retire') {
    const withNewLinks = linkLines.reduce<SessionStatus>((x, l) => {
      const linked = findSubject(l.subject) ?? linkableMilestone(o, l.subject)
      if (!linked) return x
      const key = askIds.has(l.ref) ? 'askSubjects' : 'prSubjects'
      return { ...x, [key]: { ...x[key], [l.ref]: linksWith(x[key][l.ref] ?? [], linked.id) } }
    }, o)
    const settled = o.goal?.isAwaitingMilestones
      ? o
      : withHeldMilestonesOpen(
          withWorkDoneMilestones(withNewLinks, now, hasChoice),
          now,
          askIds,
          [withNewLinks, start],
          prRefs,
        )
    const milestones =
      op.kind === 'goal'
        ? op.milestones
            .slice(0, MILESTONES_MAX)
            .map(m => ({ name: clipWords(m.name, NAME_KEPT), status: m.status, text: clipWords(m.text, TEXT_KEPT) }))
        : []
    const placed = new Map(
      servesLines.flatMap(l => {
        const s = findSubject(l.subject)
        const target = l.milestone === null ? null : (findMilestone(settled, l.milestone)?.name ?? l.milestone)
        return s ? [[s.id, target] as const] : []
      }),
    )
    const unplaced = op.kind === 'goal' ? goalRevision(settled, start, milestones, placed) : null
    const isLeftover = op.kind === 'goal' && unplaced === null && hasOnlyIdleWork(settled, milestones, placed, now)
    const why =
      (op.kind === 'goal' && goalLineRefusal(settled, op, unplaced === null ? null : start)) ||
      (unplaced?.length === 0 ? null : goalRefusal(withPlacedWork(settled, milestones, placed), start, op.kind, now)) ||
      (isLeftover ? 'idle-work' : null)
    const ids = why === 'work-open' && unplaced ? unplaced.map(s => s.id) : []
    if (why !== null) return { ...o, goalRefused: { line: op.kind, why, ...(ids.length > 0 ? { unplaced: ids } : {}) } }
    if (op.kind === 'retire') return withoutGoal(o)

    return inferredGoal(o, clipWords(op.text, DESCRIPTION_KEPT), milestones, now, unplaced !== null)
  }
  if (o.goal === null) return o
  if (op.kind === 'milestone') return addMilestone(o, op, now)
  const subject = findSubject(op.subject)
  const milestone = op.milestone === null ? null : linkableMilestone(o, op.milestone)
  if (!subject || (op.milestone !== null && !milestone)) return o
  const isOtherVersion = milestone !== null && namesOtherVersion(subject.name, milestone.name)

  return { ...o, serves: { ...o.serves, [subject.id]: milestone === null || isOtherVersion ? 'none' : milestone.id } }
}

/**
 * Whether `op` belongs to a refused GOAL line, as the Status `last` stands without it: the line, or a MILESTONE or
 * SERVES line for a milestone `last` lacks.
 */
export function isRefusedGoalPart(last: SessionStatus, op: Op): boolean {
  if (op.kind === 'goal') return true
  if (op.kind === 'milestone') return findMilestone(last, op.name) === null
  return op.kind === 'serves' && op.milestone !== null && findMilestone(last, op.milestone) === null
}

/**
 * Whether a GOAL line names another goal than the one `o` runs, as `namesGoal` reads it. The MILESTONE and SERVES lines
 * beside such a line when code refuses it belong to the refused goal.
 */
export const namesOtherGoal = (o: SessionStatus, op: Extract<Op, { kind: 'goal' }>): boolean => !namesGoal(o, op)

/** The Status with no goal: its milestones go, and so do the links to them. */
function withoutGoal(o: SessionStatus): SessionStatus {
  const { goalRemovedFor: _, ...rest } = withFinishedKept(o)

  return withoutLinksTo({ ...rest, goal: null, goalRefused: null, milestones: [], serves: {} }, [])
}

/** Remove goal at `now`: the goal goes, the call is told not to set it again, and Undo can bring it back. */
export function removeGoal(o: SessionStatus, now: number): SessionStatus {
  const g = o.goal
  if (g === null) return o
  const removedGoals = [...o.removedGoals.filter(k => k !== nameKey(g.text)), nameKey(g.text)]
  const goalRemoved = {
    goal: g,
    removedAt: now,
    milestones: o.milestones,
    serves: o.serves,
    askSubjects: o.askSubjects,
    prSubjects: o.prSubjects,
  }

  return { ...withoutGoal(o), removedGoals: removedGoals.slice(-REMOVED_KEPT), goalRemoved }
}

/** Undo of Remove goal: the goal comes back with its milestones and links, and the call may set it again. */
export function restoreGoal(o: SessionStatus): SessionStatus {
  const r = o.goalRemoved
  if (r === null || o.goal !== null) return o
  const key = nameKey(r.goal.text)
  const subjectIds = new Set(o.subjects.map(s => s.id))
  const serves = Object.fromEntries(Object.entries(r.serves).filter(([id]) => subjectIds.has(id)))

  return {
    ...o,
    goal: r.goal,
    milestones: r.milestones,
    serves,
    askSubjects: r.askSubjects,
    prSubjects: r.prSubjects,
    removedGoals: o.removedGoals.filter(k => k !== key),
    goalRemoved: null,
  }
}

/**
 * A goal the person typed, which makes the goal theirs. A rewording of a goal that is not met keeps its milestones and
 * needs no message, and so does an edit of the words over milestones the agent set. A met goal
 * typed again is a new goal. Any other goal replaces it, unlinks every subject, and carries the milestones until the
 * Status call that reads it keeps the ones it names. The page draws none of them until then.
 */
export function setTypedGoal(o: SessionStatus, text: string, now: number): SessionStatus {
  const typed = clipWords(text, DESCRIPTION_KEPT)
  if (typed === '') return o
  const g = o.goal
  const isReworded = g !== null && g.metAt === null && hasSameWords(g.text, typed)
  if (isReworded) return { ...o, goal: { ...g, text: typed, source: 'typed' } }
  const edited = editedPlanGoal(o, typed)
  if (edited) return { ...o, goal: edited }
  const goal: StatusGoal = {
    text: typed,
    setAt: now,
    metAt: null,
    was: g?.text ?? null,
    isAwaitingMilestones: true,
    source: 'typed',
  }

  return { ...o, goal, goalRemoved: null, goalRefused: null, serves: {} }
}
