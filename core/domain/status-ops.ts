import type { Milestone, SessionStatus, Subject } from '../../types'
import { canUndoStart, restatesUndoneGoal, withStartSettled, withSuggestionLines } from './goal-suggestions'
import type { Op, StatusAnswer } from './status'
import { isAgentsChange, isSetByAgent } from './status-agent-plan'
import { isSubjectSeen } from './status-children'
import {
  clipWords,
  findSubject,
  EMPTY_SESSION_STATUS,
  hasSameWords,
  IDLE_AFTER_MS,
  isNumberOnly,
  isOpen,
  isUnderWay,
  NAME_KEPT,
  nameKey,
  TEXT_KEPT,
} from './status-limits'
import type { OpenStatus } from './status-limits'
import {
  applyGoalOp,
  findMilestone,
  isRefusedGoalPart,
  linkableMilestone,
  namesOtherGoal,
  withNextMilestone,
  moveMilestone,
  withRestatedGoalAsMilestones,
} from './status-goal-ops'
import { withReleaseSettled } from './status-goal-gate'
import { headAfterLine, withStaleDescriptionCleared } from './status-head-ops'
import { openedAtOf, settleGoal, withKeptOpenMilestones } from './status-milestone-work'
import { withNoGoalNoted, withRemovalChecked } from './status-next-goal'
import { holdingPrRefs, linkedPrRef, NO_PRS } from './status-prs'
import type { StatusPrs } from './status-prs'
import {
  clearMilestoneNeed,
  hasChoiceIn,
  withDecision,
  withoutAnsweredSteps,
  withoutOutdatedSteps,
  writeStep,
  writeStillNeeds,
} from './status-steps'
import { linksOfOpen, linksWith, linksWithout, withWorkMoved } from './status-work-links'

/**
 * Subject changes first, then the goal, then milestones, then reversals and the head, then links. So the goal's guard
 * reads the subjects as the answer left them, a MILESTONE line adds to a goal the same answer set, a WAS or LINK can
 * name a subject the same answer added, and the head reads the subjects as the answer left them. A STEP line is also
 * read before a GOAL line, since one for the person keeps the goal unmet. NEXT moves its
 * milestone once the goal has settled, so a goal just set keeps its plan's order before NEXT moves one.
 */
const OP_ORDER: Record<Op['kind'], number> = {
  none: 0,
  new: 0,
  set: 0,
  done: 0,
  drop: 0,
  goal: 1,
  retire: 1,
  milestone: 2,
  head: 3,
  was: 3,
  link: 4,
  serves: 4,
  next: 4,
  step: 4,
  decided: 4,
  'no-goal': 4,
  suggest: 4,
  'no-suggest': 4,
}

const GOAL_LINES: ReadonlySet<Op['kind']> = new Set(['goal', 'retire'])
/** The lines that name only milestones. A SET, DONE, DROP, WAS or LINK line may name a subject instead. */
const MILESTONE_LINES: ReadonlySet<Op['kind']> = new Set(['milestone', 'serves', 'next', 'step'])

/**
 * The list after `ops`, applied at `now`. `askIds` are the open asks and `prs` the session's PRs: a LINK may name an
 * open one, and the links of closed asks and ended PRs go. A line that names an id or a name the list does not hold, or an ask or a PR that
 * is not open, changes nothing. A GOAL line that restates a goal just set gives its milestones, so the SERVES lines
 * that name them link. A GOAL or RETIRE line from a call that read the Status before the person removed the goal changes
 * nothing: the call judged a goal that is gone, and the next call reads the removal. `readRemovedAt` is when the person
 * removed the goal of the removal the call read, or null when it read none. Beside a GOAL line code refused that names
 * another goal, as `namesOtherGoal` says, a MILESTONE or SERVES line for a milestone the goal lacks changes nothing,
 * since it belongs to the refused goal, unless the goal waits for its milestones, which MILESTONE lines give it.
 * Nor does any line for a goal or a milestone from a call that read the Status before the agent set another goal,
 * or the person started a suggested one or took it off: a milestone it calls done was done for the goal it read. When
 * the agent's plan is in place, a line for a milestone missing from `readMilestones`, or whose `name` or `changedAt`
 * differs from it, changes nothing, while lines for untouched milestones still apply. A GOAL line for a started goal the
 * person took off changes nothing.
 */
export function applyOps(
  last: SessionStatus | null,
  ops: Op[],
  now: number,
  askIds: ReadonlySet<string>,
  readSetAt: number | null = last?.goal?.setAt ?? null,
  readRemovedAt: number | null = last?.goalRemoved?.removedAt ?? null,
  prs: StatusPrs = NO_PRS,
  readMilestones: readonly Milestone[] = last?.milestones ?? [],
): SessionStatus {
  let o: SessionStatus = {
    ...(last ?? EMPTY_SESSION_STATUS),
    subjects: (last?.subjects ?? []).map(s => ({ ...s })),
    children: (last?.children ?? []).map(c => ({ ...c })),
    milestones: (last?.milestones ?? []).map(m => ({ ...m })),
    serves: { ...last?.serves },
    askSubjects: linksOfOpen(last?.askSubjects ?? {}, askIds),
    prSubjects: linksWithout(last?.prSubjects ?? {}, prs.ended),
    goalRefused: null,
  }
  const closedHere = new Set<string>()
  const find = (ref: string) => findSubject(o.subjects, ref)
  /**
   * A subject as `find` reads it, or by name among the subjects this answer closed. Goal lines apply after the subject
   * lines, so a SERVES line can then still place work that started and finished in this exchange, which has no id yet.
   */
  const findPlaced = (ref: string) => {
    const key = nameKey(clipWords(ref, NAME_KEPT))

    return find(ref) ?? o.subjects.findLast(s => closedHere.has(s.id) && nameKey(s.name) === key) ?? null
  }
  /**
   * The subject that closed since the person last looked whose name `name` repeats word for word, the latest first. A
   * NEW for it reopens it, so the page shows one row for the piece, not one for each time it finished. A longer name,
   * as "Retry button release" after "Retry button", is other work. A subject this answer closed is not reopened by it,
   * so a DONE and a NEW for follow-up work stay two rows.
   */
  const closedUnseen = (name: string) => {
    const key = nameKey(clipWords(name, NAME_KEPT))

    return (
      o.subjects.findLast(
        s => !isOpen(s) && !closedHere.has(s.id) && !isSubjectSeen(o, s) && nameKey(s.name) === key,
      ) ?? null
    )
  }
  /** A was line and a merged line stay until the person has seen them. The page shows them only on rows that changed since the last look. */
  const forgetSeenWas = (s: Subject) => {
    if (isSubjectSeen(o, s)) {
      s.was = null
      s.merged = null
    }
  }
  /** A subject folded into another comes back out: the other no longer names it as merged. */
  const unfold = (s: Subject) => {
    const target = s.into === null ? undefined : o.subjects.find(x => x.id === s.into)
    if (target?.merged)
      target.merged =
        target.merged
          .split(', ')
          .filter(name => name !== s.name)
          .join(', ') || null
    s.into = null
  }
  const set = (s: Subject, status: OpenStatus, text: string) => {
    const isUnchanged = s.status === status && hasSameWords(s.text, text)
    const isIdle = now - s.changedAt >= IDLE_AFTER_MS
    const isWorkResumed = status === 'working' && isIdle
    if (isUnchanged && !isWorkResumed) {
      if (isIdle && isUnderWay(s)) s.keptAt = now
      return
    }
    if (s.closedAt !== null) s.openedAt = now
    s.status = status
    s.text = clipWords(text, TEXT_KEPT)
    s.closedAt = null
    delete s.stillNeeds
    unfold(s)
    forgetSeenWas(s)
    s.changedAt = now
  }
  /** Each milestone the answer names in a line that keeps it, with the first such line. A DONE line closes a milestone of the goal before a goal awaiting its milestones without keeping it. */
  const named = new Map<string, number>()
  const setOpen = new Set<string>()
  let isOtherGoalRefused = false
  let nextRef: string | null = null
  const markNamed = (m: Milestone | null, line: number) => {
    if (m) named.set(m.id, Math.min(line, named.get(m.id) ?? Infinity))
  }
  const servesLines = ops.flatMap(op => (op.kind === 'serves' ? [op] : []))
  const heldPrs = holdingPrRefs(prs)
  const hasChoice = hasChoiceIn(ops)
  const linkLines = ops.flatMap(op => {
    if (op.kind !== 'link') return []
    const ref = askIds.has(op.ref) ? op.ref : linkedPrRef(op.ref, prs.open)
    return ref === null ? [] : [{ ...op, ref }]
  })
  /** The name of each milestone an applied GOAL line replaced, by the id the call read, so a later SERVES, NEXT, LINK or WAS line that names the kept milestone by id still finds it. */
  const replacedMilestones = new Map<string, string>()
  const isGoalRemovedSinceRead = last?.goal === null && isRemovedSinceRead(last, readRemovedAt)
  const isPlannedGoalSetSinceRead =
    last !== null && (isSetByAgent(last) || canUndoStart(last)) && last.goal?.setAt !== readSetAt
  const isStartUndoneSinceRead =
    readSetAt !== null && last?.goal?.setAt !== readSetAt && (last?.undoneGoals ?? []).some(g => g.setAt >= readSetAt)
  const isOtherGoalRead = isPlannedGoalSetSinceRead || isStartUndoneSinceRead
  const readById = new Map(readMilestones.map(m => [m.id, m]))
  const staleMilestones = new Set(
    last !== null && isSetByAgent(last)
      ? last.milestones
          .filter(m => {
            const was = readById.get(m.id)
            return was === undefined || nameKey(was.name) !== nameKey(m.name) || was.changedAt !== m.changedAt
          })
          .map(m => m.id)
      : [],
  )
  const isOfEarlierGoal = (op: Op) =>
    (isGoalRemovedSinceRead && GOAL_LINES.has(op.kind)) ||
    (isOtherGoalRead && (GOAL_LINES.has(op.kind) || MILESTONE_LINES.has(op.kind)))
  const setsUndoneGoal = (op: Op) => op.kind === 'goal' && last !== null && restatesUndoneGoal(last, op.text)
  const judged = ops.filter(op => !isOfEarlierGoal(op) && !setsUndoneGoal(op))
  /** The milestone a line names, or null when the line is from a call that read another goal or a stale version of it. */
  const milestoneIn = (ref: string) => {
    if (isOtherGoalRead) return null
    const m = findMilestone(o, ref)
    return m && !staleMilestones.has(m.id) ? m : null
  }
  const ordered = withRestatedGoalAsMilestones(last, judged, readSetAt)
    .map((op, n) => ({ op, n }))
    .sort((x, y) => OP_ORDER[x.op.kind] - OP_ORDER[y.op.kind] || x.n - y.n)
  const keptRef = (ref: string) => replacedMilestones.get(ref) ?? ref
  const writeStepOf = (op: Extract<Op, { kind: 'step' }>) => {
    const milestone = milestoneIn(op.ref)
    if (milestone) writeStep(milestone, op, now)
  }
  for (const { op: written, n } of ordered) {
    const op =
      written.kind === 'next' || written.kind === 'was' || written.kind === 'step'
        ? { ...written, ref: keptRef(written.ref) }
        : written.kind === 'link'
          ? { ...written, subject: keptRef(written.subject) }
          : written
    if (op.kind === 'none' || op.kind === 'no-goal' || op.kind === 'suggest' || op.kind === 'no-suggest') continue
    if (op.kind === 'decided') {
      o.decided = withDecision(o.decided ?? [], op, now)
      continue
    }
    if (op.kind === 'step') {
      writeStepOf(op)
      continue
    }
    if (op.kind === 'next') {
      const milestone = milestoneIn(op.ref)
      if (!milestone) continue
      markNamed(milestone, n)
      nextRef = op.ref
      continue
    }
    if (op.kind === 'goal' || op.kind === 'retire' || op.kind === 'milestone' || op.kind === 'serves') {
      const isOfRefusedGoal =
        op.kind !== 'goal' && isOtherGoalRefused && !o.goal?.isAwaitingMilestones && isRefusedGoalPart(o, op)
      if (isOfRefusedGoal) continue
      const found = o
      const line = op.kind === 'serves' && op.milestone !== null ? { ...op, milestone: keptRef(op.milestone) } : op
      if (line.kind === 'milestone') {
        const known = findMilestone(o, line.name)
        if (known && staleMilestones.has(known.id)) continue
      }
      if (line.kind === 'serves' && line.milestone !== null) {
        const target = findMilestone(o, line.milestone)
        if (target && staleMilestones.has(target.id)) continue
      }
      if (op.kind === 'goal' || op.kind === 'retire') {
        for (const each of ops) if (each.kind === 'step') writeStepOf(each)
        o = withKeptOpenMilestones(o, last, setOpen, now)
      }
      o = applyGoalOp(o, line, now, findPlaced, askIds, last ?? o, servesLines, linkLines, heldPrs, hasChoice)
      if (op.kind === 'goal') isOtherGoalRefused = o.goalRefused?.line === 'goal' && namesOtherGoal(found, op)
      if (op.kind === 'goal' && o.milestones !== found.milestones)
        for (const m of found.milestones) replacedMilestones.set(m.id, m.name)
      if (op.kind === 'milestone') {
        const milestone = findMilestone(o, op.name)
        markNamed(milestone, n)
        if (milestone) setOpen.add(milestone.id)
      }
      if (line.kind === 'serves' && line.milestone !== null) markNamed(findMilestone(o, line.milestone), n)
    } else if (op.kind === 'head') {
      if (!isNumberOnly(op.title)) o.head = headAfterLine(o, op, last?.subjects ?? [], now)
    } else if (op.kind === 'link') {
      const child = o.children.find(c => c.id === op.ref)
      const subject = find(op.subject)
      const foundMilestone = subject || isOtherGoalRead ? null : linkableMilestone(o, op.subject)
      const milestone = foundMilestone && !staleMilestones.has(foundMilestone.id) ? foundMilestone : null
      const linked = subject ?? milestone
      if (child && subject) {
        if (child.subjectId !== null && child.subjectId !== subject.id) child.movedAt = now
        child.subjectId = subject.id
      } else if (linked && askIds.has(op.ref)) o.askSubjects[op.ref] = linksWith(o.askSubjects[op.ref] ?? [], linked.id)
      else if (linked) {
        const pr = linkedPrRef(op.ref, prs.open)
        if (pr !== null) o.prSubjects[pr] = linksWith(o.prSubjects[pr] ?? [], linked.id)
      }
      markNamed(milestone, n)
    } else if (op.kind === 'new') {
      if (isNumberOnly(op.name)) continue
      const known = find(op.name)
      const repeated = known && isOpen(known) ? known : closedUnseen(op.name)
      if (repeated) {
        set(repeated, op.status, op.text)
        continue
      }
      const s: Subject = {
        id: `s${o.nextId}`,
        name: clipWords(op.name, NAME_KEPT),
        status: op.status,
        text: clipWords(op.text, TEXT_KEPT),
        was: null,
        merged: null,
        createdAt: now,
        changedAt: now,
        closedAt: null,
        into: null,
      }
      o = { ...o, nextId: o.nextId + 1, subjects: [...o.subjects, s] }
    } else {
      const s = find(op.ref)
      const milestone = s ? null : milestoneIn(op.ref)
      if (milestone && isAgentsChange(o, milestone, op.kind)) continue
      if (milestone) moveMilestone(o, milestone, op, now)
      if (milestone && op.kind === 'set') setOpen.add(milestone.id)
      if (op.kind !== 'done') markNamed(milestone, n)
      if (!s) continue
      if (op.kind === 'set') set(s, op.status, op.text)
      else if (op.kind === 'done') {
        const isNeedChanged = writeStillNeeds(s, op.stillNeeds)
        const wasDone = s.status === 'done'
        if (wasDone && !isNeedChanged) continue
        if (isNeedChanged && !s.stillNeeds) clearMilestoneNeed(o, s)
        const isRealWorkDropped = !wasDone && s.closedAt !== null && openedAtOf(s) < s.closedAt
        if (isOpen(s) || isRealWorkDropped) s.closedAt = now
        s.status = 'done'
        unfold(s)
        if (op.text) s.text = clipWords(op.text, TEXT_KEPT)
        forgetSeenWas(s)
        s.changedAt = now
        closedHere.add(s.id)
      } else if (op.kind === 'drop') {
        const target = op.into ? find(op.into) : null
        const wasOpen = isOpen(s)
        if (wasOpen) s.closedAt = now
        unfold(s)
        s.status = 'dropped'
        delete s.stillNeeds
        s.text = clipWords(op.why, TEXT_KEPT)
        s.into = target && target.id !== s.id ? target.id : null
        s.changedAt = now
        closedHere.add(s.id)
        if (target && s.into) {
          forgetSeenWas(target)
          target.merged = target.merged ? `${target.merged}, ${s.name}` : s.name
          target.changedAt = now
          if (wasOpen && openedAtOf(s) < openedAtOf(target)) target.openedAt = openedAtOf(s)
          o = { ...o, ...withWorkMoved(o, s.id, target.id) }
        }
      } else {
        forgetSeenWas(s)
        s.was = op.text
        s.changedAt = now
      }
    }
  }
  o = withStaleDescriptionCleared(withSuggestionLines(o, ops), last, now)
  const kept = withKeptOpenMilestones(o, last, setOpen, now)
  const settled = withoutOutdatedSteps(
    settleGoal(kept, now, readSetAt, named, askIds, last ?? o, heldPrs, hasChoice),
    last,
    now,
  )

  return nextRef === null ? settled : withNextMilestone(settled, nextRef, now)
}

/** Whether the person removed the goal after the call read the Status: the removal is not the one the call read. */
function isRemovedSinceRead(o: SessionStatus, readRemovedAt: number | null): boolean {
  return o.goalRemoved !== null && o.goalRemoved.removedAt !== readRemovedAt
}

/**
 * The Status after an answer, applied at `now`. `askIds` are the open asks, and `prs` the session's PRs. A
 * removed goal's Undo lasts until an answer applies from a call that read the Status after the removal: the call moved
 * on from it. A refused GOAL or RETIRE line is kept for one call: the answer after it, with lines or NO CHANGE, read it.
 * An answer whose only lines are `GOAL: -` changes nothing but the note of the work it judged.
 *
 * `readReleasedAt` is the goal's `releasedSetAt` as the call read it, which `withReleaseSettled` needs.
 * `readMilestones` are the milestones as the call read them, so a same-goal `set_milestones` edit blocks stale lines
 * on changed milestones while keeping lines on untouched ones.
 */
export function applyStatus(
  read: SessionStatus | null,
  answer: StatusAnswer,
  now: number,
  askIds: ReadonlySet<string>,
  readSetAt: number | null = read?.goal?.setAt ?? null,
  readRemovedAt: number | null = read?.goalRemoved?.removedAt ?? null,
  prs: StatusPrs = NO_PRS,
  readReleasedAt: number | null = read?.goal?.releasedSetAt ?? null,
  readMilestones: readonly Milestone[] = read?.milestones ?? [],
): SessionStatus | null {
  const releasedAt = read?.goal?.releasedSetAt
  if (read && releasedAt !== undefined) {
    const apply = (o: SessionStatus) =>
      applyStatus(o, answer, now, askIds, readSetAt, readRemovedAt, prs, null, readMilestones)

    return withReleaseSettled(read, apply, readReleasedAt !== releasedAt, now)
  }
  const last = read && withoutAnsweredSteps(read, read.askSubjects, askIds)
  const isNoGoalOnly = answer.kind === 'ops' && answer.ops.every(op => op.kind === 'no-goal')
  const changes = answer.kind === 'ops' && !isNoGoalOnly ? answer.ops : null
  const hasDeadLinks =
    last !== null &&
    (Object.keys(last.askSubjects).some(ask => !askIds.has(ask)) ||
      Object.keys(last.prSubjects).some(ref => prs.ended.has(ref)))
  const pruned =
    last && (last.goalRefused || hasDeadLinks)
      ? {
          ...last,
          goalRefused: null,
          ...(hasDeadLinks
            ? {
                askSubjects: linksOfOpen(last.askSubjects, askIds),
                prSubjects: linksWithout(last.prSubjects, prs.ended),
              }
            : {}),
        }
      : last
  const o = changes ? applyOps(last, changes, now, askIds, readSetAt, readRemovedAt, prs, readMilestones) : pruned
  if (o === null) return null
  const settled = changes ? o : settleGoal(o, now, readSetAt, new Map(), askIds, o, holdingPrRefs(prs), false)
  const isReadBeforeRemoval = isRemovedSinceRead(settled, readRemovedAt)
  const isUndoKept = settled.goalRemoved === null || isReadBeforeRemoval
  const kept = withRemovalChecked(isUndoKept ? settled : { ...settled, goalRemoved: null }, isReadBeforeRemoval)

  return withStartSettled(withNoGoalNoted(kept, answer, askIds), readSetAt)
}
