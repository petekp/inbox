import type { GoalRefusal, Milestone, SessionStatus, Subject } from '../../types'
import type { Op } from './status'
import { findMilestone } from './status-goal-ops'
import { clipWords, findSubject, isOpen, NAME_KEPT, nameKey } from './status-limits'
import { hasRunningGoal } from './status-next-goal'
import { applyStatus } from './status-ops'

/** The refusals a GOAL line that revises the goal gets when no SERVES line gives a milestone it adds work. */
const SERVES_FIXES: ReadonlySet<GoalRefusal['why']> = new Set(['work-open', 'moved', 'no-work'])

export const milestoneKey = (name: string) => nameKey(clipWords(name, NAME_KEPT))

/** The GOAL line refused in `after` on the running inferred goal of `last`, with no unplaced work, or null. */
function refusedRevision(last: SessionStatus | null, after: SessionStatus | null, ops: readonly Op[]) {
  const refusal = after?.goalRefused ?? null
  const g = last?.goal ?? null
  const line = [...ops].reverse().find(op => op.kind === 'goal')
  const isRefused = refusal !== null && refusal.line === 'goal' && refusal.unplaced === undefined
  const isRevisable = last !== null && g !== null && g.source === 'inferred' && !g.isAwaitingMilestones
  if (!isRefused || !isRevisable || !hasRunningGoal(last) || line?.kind !== 'goal') return null

  return { last, refusal, line }
}

/** Whether `ops`, applied to `last` at `now`, set the goal. */
const setsGoal = (last: SessionStatus, ops: readonly Op[], now: number, askIds: ReadonlySet<string>) =>
  applyStatus(last, { kind: 'ops', ops: [...ops] }, now, askIds)?.goal?.setAt === now

/** The SERVES lines, with NEW before each, that give each milestone in `names` new work. */
const newWorkFor = (names: readonly string[]): Op[] =>
  names.flatMap(name => [
    { kind: 'new', status: 'queued', name: `${name} work`, text: '' },
    { kind: 'serves', subject: `${name} work`, milestone: name },
  ])

/**
 * The names of the open milestones a refused GOAL line adds to the running inferred goal with no SERVES line for the
 * work toward them, when a SERVES line for new work toward each would let the line apply. `goalRevision` takes such a
 * line as a revision only once a SERVES line gives each added milestone work.
 */
export function unservedMilestones(
  last: SessionStatus | null,
  after: SessionStatus | null,
  ops: readonly Op[],
  now: number,
  askIds: ReadonlySet<string>,
): string[] {
  const found = refusedRevision(last, after, ops)
  if (found === null || !SERVES_FIXES.has(found.refusal.why)) return []
  const had = new Set(found.last.milestones.filter(m => m.status !== 'dropped').map(m => milestoneKey(m.name)))
  const served = new Set(ops.flatMap(op => (op.kind === 'serves' && op.milestone ? [milestoneKey(op.milestone)] : [])))
  const names = found.line.milestones
    .filter(m => isOpen(m) && !had.has(milestoneKey(m.name)) && !served.has(milestoneKey(m.name)))
    .map(m => m.name)

  return names.length > 0 && setsGoal(found.last, [...ops, ...newWorkFor(names)], now, askIds) ? names : []
}

export function unservedAsk(names: readonly string[]): string {
  const list = names.map(n => `"${n}"`).join(', ')

  return `Code refused your GOAL line: it adds ${list} to the goal, and no SERVES line gives ${names.length === 1 ? 'it' : 'them'} work. A GOAL line that revises the goal adds a milestone only with SERVES for the work toward it. For each, write SERVES: subject | milestone for the work toward it, with NEW before it for work that has no subject yet, queued when it has not started. Your GOAL line then applies, so do not write it again. When the exchange shows no work toward it, write NO CHANGE.`
}

/** The refusals a GOAL line gets when it renames every milestone that holds open work, so it is no revision. */
const LEFT_OUT_FIXES: ReadonlySet<GoalRefusal['why']> = new Set(['work-open', 'no-work'])

/**
 * Open milestones of the running goal that a refused GOAL line leaves out and the open work they hold, the names of
 * the open milestones it adds with no SERVES line for them, and the Status the answer read.
 */
type LeftOut = { milestones: Milestone[]; work: Subject[]; unserved: string[]; last: SessionStatus }

/**
 * The open milestones of the running inferred goal that hold open work and that a GOAL line refused as `work-open` or
 * `no-work` leaves out, when it names none of them again with an open status. `goalRevision` takes a line as a
 * revision only when it names again a milestone that holds open work, so a line that renames each such milestone is no
 * revision. A new milestone the answer moves their work to stands for one of them. Null as well when the line would
 * still be refused with them named again in place of those, the answer's lines for its new milestones left out, and
 * new work for each milestone it adds.
 */
export function leftOutMilestones(
  last: SessionStatus | null,
  after: SessionStatus | null,
  ops: readonly Op[],
  now: number,
  askIds: ReadonlySet<string>,
): LeftOut | null {
  const found = refusedRevision(last, after, ops)
  if (found === null || !LEFT_OUT_FIXES.has(found.refusal.why) || after === null) return null
  const { last: o, line } = found
  const named = new Set(line.milestones.filter(isOpen).map(m => milestoneKey(m.name)))
  const work = o.subjects.filter(s => {
    const current = after.subjects.find(x => x.id === s.id)
    const isHeld = o.milestones.some(m => isOpen(m) && o.serves[s.id] === m.id)
    return current !== undefined && isOpen(current) && isHeld
  })
  const holding = o.milestones.filter(m => isOpen(m) && work.some(s => o.serves[s.id] === m.id))
  if (holding.length === 0 || holding.some(m => named.has(milestoneKey(m.name)))) return null
  const had = new Set(o.milestones.filter(m => m.status !== 'dropped').map(m => milestoneKey(m.name)))
  const heldIds = new Set(work.map(s => s.id))
  const servesKeys = (isFor: (subject: string) => boolean) =>
    new Set(
      ops.flatMap(op =>
        op.kind === 'serves' && op.milestone && isFor(op.subject) ? [milestoneKey(op.milestone)] : [],
      ),
    )
  const renames = servesKeys(subject => heldIds.has(findSubject(o.subjects, subject)?.id ?? ''))
  const served = servesKeys(() => true)
  const holdingKeys = new Set(holding.map(m => milestoneKey(m.name)))
  const added = line.milestones.filter(
    m => isOpen(m) && !had.has(milestoneKey(m.name)) && !renames.has(milestoneKey(m.name)),
  )
  const namedAgain: Op = {
    ...line,
    milestones: [
      ...line.milestones.filter(m => !renames.has(milestoneKey(m.name)) && !holdingKeys.has(milestoneKey(m.name))),
      ...holding.map(m => ({ status: m.status, name: m.name, text: m.text })),
    ],
  }
  const fixed = [...ops.filter(op => !isRefusedGoalPart(o, op)), namedAgain, ...newWorkFor(added.map(m => m.name))]
  const unserved = added.filter(m => !served.has(milestoneKey(m.name))).map(m => m.name)

  return setsGoal(o, fixed, now, askIds) ? { milestones: holding, work, unserved, last: o } : null
}

export function leftOutAsk({ milestones, work, unserved }: LeftOut): string {
  const list = milestones.map(m => `"${m.name}"`).join(', ')
  const holds = milestones.length === 1 ? 'holds' : 'hold'
  const stands = milestones.length === 1 ? 'it stands' : 'each stands'
  const adds =
    unserved.length === 0
      ? ''
      : ` It adds ${unserved.map(n => `"${n}"`).join(', ')} with no work: write NEW for the work toward ${unserved.length === 1 ? 'it' : 'each'}, queued when it has not started, and SERVES: subject | milestone.`

  return `Code refused your GOAL line: it leaves out ${list}, which still ${holds} open work: ${work.map(s => s.name).join(', ')}. A GOAL line changes a goal that holds open work only when it names again, in the same words and with an open status, a milestone that holds some of that work, and gives each milestone it adds work. A milestone named in other words counts as left out. If the person revised this goal, as by naming its finish line, write the GOAL line again with ${list} in the same words and where ${stands} now, and write SERVES for the work toward each milestone it adds.${adds} If the person set a new goal while this work goes on, write NO CHANGE.`
}

/**
 * Whether `op` of a first answer belongs to its refused GOAL line: the line, or a MILESTONE or SERVES line for a
 * milestone new to `last`.
 */
export function isRefusedGoalPart(last: SessionStatus, op: Op): boolean {
  if (op.kind === 'goal') return true
  if (op.kind === 'milestone') return findMilestone(last, op.name) === null
  return op.kind === 'serves' && op.milestone !== null && findMilestone(last, op.milestone) === null
}

/** The lines of a retry that write the goal again: GOAL, MILESTONE, SERVES and NEW. */
export const isGoalAgainLine = (op: Op) =>
  op.kind === 'goal' || op.kind === 'milestone' || op.kind === 'serves' || op.kind === 'new'

/** Whether the retry's goal lines, in place of the first answer's refused GOAL line and its parts, set the goal. */
export function setsGoalAgain(
  last: SessionStatus,
  first: readonly Op[],
  retried: readonly Op[],
  now: number,
  askIds: ReadonlySet<string>,
): boolean {
  const again = retried.filter(isGoalAgainLine)
  if (!again.some(op => op.kind === 'goal')) return false

  return setsGoal(last, [...first.filter(op => !isRefusedGoalPart(last, op)), ...again], now, askIds)
}
