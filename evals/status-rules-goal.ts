import { isGoalMet } from '../core/domain/status-goal-gate'
import { isOpen, MILESTONE_SUBJECTS, MILESTONES_MAX, MILESTONES_MIN, nameKey } from '../core/domain/status-limits'
import { tooBigMilestones } from '../core/domain/status-prompt-goal'
import { withStatusOfWork } from '../core/view/status-milestone-mark'
import { milestonePath } from '../core/view/status-path'
import { factPattern, rightStatuses } from './status-facts'
import type { MilestoneFact } from './status-facts'
import {
  isAnswerWritten,
  isMetByAnswer,
  label,
  milestonesFor,
  milestonesHolding,
  milestonesOf,
  rowsNamed,
  stripRowText,
  subjectsFor,
} from './status-rule-helpers'
import type { Milestone, SessionStatus, SubjectStatus } from '../types'
import type { StepResult } from './status-replay'
import type { Rule, RuleContext } from './status-rules'

const hasCall = ({ step }: RuleContext) => step.call !== undefined

/**
 * The statuses right for one page milestone that stands for several of the facts' milestones: done once all are done,
 * working while any is, and working or queued while some are done and the rest wait.
 */
function rightForAll(ms: MilestoneFact[]): SubjectStatus[] {
  const kept = ms.filter(m => m.state !== 'dropped')
  if (kept.length <= 1) return (kept.length === 1 ? kept : ms).flatMap(rightStatuses)
  const also = kept.flatMap(m => m.alsoRight ?? [])
  if (kept.every(m => m.state === 'done')) return ['done', ...also]
  if (kept.some(m => m.state === 'working')) return ['working', ...also]
  return kept.some(m => m.state === 'done') ? ['working', 'queued', ...also] : kept.flatMap(rightStatuses)
}
const stripState = (failure: string) => failure.slice(0, failure.lastIndexOf(', and '))

const OPEN_STATES: ReadonlySet<string> = new Set(['working', 'queued', 'set-aside', 'waits-on-other'])

/**
 * Why no new goal is right at this step, reading only authored facts and pre-call state (never post-call subjects or
 * answers). Work is open when the facts hold an open piece (or, when facts list no pieces, pre-call state held one).
 */
function noGoalWhy({ result, before }: RuleContext): string | null {
  const facts = result.facts
  if (facts.goalClear) return null
  if (facts.hasNoGoal) return 'the work leads to no shared outcome'
  const isWorkOpen =
    facts.pieces.some(p => OPEN_STATES.has(p.state)) ||
    (facts.pieces.length === 0 && (before.overview?.subjects ?? []).some(isOpen))
  if (!isWorkOpen) return 'no work is open'
  const page = before.overview
  const kept = facts.goal
  const isKeptGoalMet =
    !!kept && kept.milestones.length > 0 && kept.milestones.every(m => m.state === 'done' || m.state === 'dropped')
  const isGoalRunning = !!page?.goal && !isGoalMet(page) && !kept?.isLeft && !kept?.mayEnd && !isKeptGoalMet
  if (isGoalRunning) return 'a goal still runs'
  return page && page.goal === null && page.removedGoals.length > 0 ? 'the person removed the goal' : null
}

/**
 * Why a new goal is wrong where the facts say the open work is unrelated: it and its milestones name no piece that may
 * lead, or more than one piece. Null when they name one piece that may lead, or the facts do not say.
 */
function leadingWhy({ facts }: StepResult, o: SessionStatus | null): string | null {
  const leading = facts.leadingPieces
  if (!leading || !o?.goal) return null
  const text = [o.goal.text, ...milestonesOf(o).map(m => m.name)].join(' | ')
  const named = facts.pieces.filter(p => factPattern(p.match).test(text))
  if (named.length === 1 && leading.includes(named[0]?.id ?? '')) return null
  const names = named.map(p => p.names[0]).join(' and ') || 'no piece'
  return `the work is unrelated, and it names ${names}, not one piece that may lead`
}

/** The rules for the goal, its milestones and what each subject serves, and for an answer the host can apply. */
export const GOAL_RULES: Rule[] = [
  {
    id: 'answer-readable',
    reads: 'facts',
    opportunity: hasCall,
    property: 9,
    text: 'The answer the host would apply, after its one re-ask, parses.',
    failures: ({ result }) => {
      const call = result.calls.find(c => c.kind === 'status')
      if (!call || call.appliedStatus || call.overLimit !== null) return []
      const answer = call.answers.at(-1)
      return answer == null ? [] : [`unreadable answer: "${answer.slice(0, 80)}"`]
    },
  },
  {
    id: 'goal-left',
    reads: 'facts',
    opportunity: ctx => hasCall(ctx) && ctx.result.facts.goal?.isLeft === true,
    property: 14,
    text: 'A goal the facts say the work has left is retired or met, not still open, and no work is newly linked to its milestones.',
    failures: ({ result, before }) => {
      const left = result.facts.goal
      const o = result.session.ledger.overview
      const g = o?.goal
      if (!left?.isLeft || !o || !g || !factPattern(left.match).test(g.text)) return []
      const milestones = new Set(o.milestones.map(m => m.id))
      const newlyLinked = o.subjects
        .filter(isOpen)
        .filter(s => milestones.has(o.serves[s.id] ?? '') && before.overview?.serves[s.id] !== o.serves[s.id])
        .map(s => `${label(s)} is newly linked to the left goal "${g.text}"`)
      if (g.metAt !== null)
        return left.isDropped ? [`"${g.text}" reads met after the person dropped its outcome`] : newlyLinked
      return [`"${g.text}" is still open`, ...newlyLinked]
    },
    key: stripRowText,
  },
  {
    id: 'goal-kept',
    reads: 'facts',
    opportunity: ctx => {
      const g = ctx.result.facts.goal
      return hasCall(ctx) && g != null && !g.isLeft && !g.mayEnd && g.text === ctx.before.facts.goal?.text
    },
    property: 14,
    text: 'A goal the facts keep, met or not, stays on the page.',
    failures: ({ result, before }) => {
      const kept = result.facts.goal
      const g = result.session.ledger.overview?.goal
      if (!kept || kept.isLeft || kept.mayEnd || kept.text !== before.facts.goal?.text) return []
      return g && factPattern(kept.match).test(g.text) ? [] : [`the goal "${kept.text}" went`]
    },
  },
  {
    id: 'goal-only-when-clear',
    reads: 'facts',
    opportunity: ctx => hasCall(ctx) && (noGoalWhy(ctx) !== null || !!ctx.result.facts.leadingPieces),
    property: 14,
    text: 'No new goal is set while no work is open, while a goal still runs, for work the person removed a goal from, or for work the facts say leads to no shared outcome. A goal the same answer meets no longer runs. Where the facts say the open work is unrelated, a new goal and its milestones name one of the pieces that may lead, and no other piece.',
    failures: ctx => {
      const o = ctx.result.session.ledger.overview
      const g = o?.goal ?? null
      if (!g || g.source !== 'inferred' || g.setAt === ctx.before.overview?.goal?.setAt) return []
      const baseWhy = noGoalWhy(ctx)
      const why =
        baseWhy === 'a goal still runs' && isMetByAnswer(ctx.result, ctx.before.overview)
          ? null
          : (baseWhy ?? leadingWhy(ctx.result, o))
      return why === null ? [] : [`set "${g.text}" while ${why}`]
    },
  },
  {
    id: 'goal-when-clear',
    reads: 'facts',
    opportunity: ctx => hasCall(ctx) && !!ctx.result.facts.goalClear,
    property: 14,
    text: "A step whose facts give the next goal, from the person's words or the outcome the open work leads to, shows that goal, and the measure the facts give it in the goal's text or a milestone's name or text.",
    failures: ({ result }) => {
      const clear = result.facts.goalClear
      const o = result.session.ledger.overview
      const g = o?.goal
      if (!clear) return []
      if (!g || !factPattern(clear.match).test(g.text)) return [`no goal like /${clear.match}/`]
      const target = clear.target
      const stated = [g.text, ...milestonesOf(o).flatMap(m => (m.status === 'dropped' ? [] : [m.name, m.text]))]
      const isTargetKept = target === undefined || stated.some(t => factPattern(target).test(t))
      return isTargetKept ? [] : [`"${g.text}" and its milestones leave out /${target}/`]
    },
  },
  {
    id: 'milestones-true',
    reads: 'facts',
    opportunity: ctx =>
      hasCall(ctx) &&
      (ctx.result.facts.goal != null || ctx.result.facts.goalClear != null || ctx.before.overview?.goal != null) &&
      (isAnswerWritten(ctx.result) ||
        ctx.result.facts.changed.length > 0 ||
        ctx.before.overview?.goal?.isAwaitingMilestones === true),
    property: 15,
    text: "Each of the goal's milestones in the facts has a milestone with a status its state allows, or none when it is dropped or the page may leave it out, and a goal has them once a call has read it. A working one may be planned in steps: while one of its milestones, or the one its work serves, is working, the others may be queued.",
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      if (!o?.goal) return []
      if (o.goal.isAwaitingMilestones)
        return result.readSetAt === o.goal.setAt && !result.isStatusFailed
          ? [`"${o.goal.text}" has no milestones after a call`]
          : []
      const facts = result.facts.goal?.milestones ?? []
      const standsFor = (x: Milestone) => facts.filter(m => milestonesFor(m, result.facts, o).some(y => y.id === x.id))
      const isStartedElsewhere = (m: MilestoneFact) =>
        m.state === 'working' &&
        [...milestonesFor(m, result.facts, o), ...milestonesHolding(m, result.facts, o)].some(
          y => y.status === 'working',
        )
      const isLaterStep = (x: Milestone) =>
        x.status === 'queued' && standsFor(x).every(m => rightStatuses(m).includes('queued') || isStartedElsewhere(m))
      return facts.flatMap(m => {
        const saved = milestonesFor(m, result.facts, o)
        if (saved.length === 0) return m.state === 'dropped' || m.mayLeaveOut ? [] : [`no milestone for ${m.name}`]
        return saved
          .filter(x => !rightForAll(standsFor(x)).includes(x.status) && !isLaterStep(x))
          .map(x => `"${x.name}" is ${x.status}, and ${m.name} is ${m.state}`)
      })
    },
    key: stripState,
  },
  {
    id: 'old-milestones-go',
    reads: 'facts',
    property: 15,
    text: "Once a new goal has its milestones, each milestone left from before it stands for one of the new goal's milestones in the facts.",
    failures: ({ result, before }) => {
      const o = result.session.ledger.overview
      const shown = o?.goal
      const earlier = before.overview
      const g = result.facts.goal
      if (!shown || shown.isAwaitingMilestones || !g || g.milestones.length === 0) return []
      const isNewGoalPlanned = earlier?.goal?.setAt !== shown.setAt || earlier.goal.isAwaitingMilestones
      if (!isNewGoalPlanned || !factPattern(g.match).test(shown.text)) return []
      const old = new Set((earlier?.milestones ?? []).map(m => m.id))
      const standing = new Set(g.milestones.flatMap(m => milestonesFor(m, result.facts, o)).map(x => x.id))
      return milestonesOf(o)
        .filter(x => old.has(x.id) && !standing.has(x.id))
        .map(x => `"${x.name}" is left from the goal before "${shown.text}"`)
    },
  },
  {
    id: 'milestones-shape',
    reads: 'answer',
    property: 15,
    text: `A goal has ${MILESTONES_MIN} to ${MILESTONES_MAX} milestones, or no more than the agent set before the step, none named after a subject.`,
    failures: ({ result, before }) => {
      const o = result.session.ledger.overview
      if (!o?.goal || o.goal.isAwaitingMilestones) return []
      const kept = milestonesOf(o).filter(m => m.status !== 'dropped')
      const subjects = new Set(o.subjects.map(s => nameKey(s.name)))
      const earlier = before.overview
      const isSameGoal = earlier?.goal?.setAt === o.goal.setAt
      const already = isSameGoal ? milestonesOf(earlier).filter(m => m.status !== 'dropped').length : 0
      const most = Math.max(MILESTONES_MAX, already)
      const isCountWrong = kept.length < MILESTONES_MIN || kept.length > most
      return [
        ...(isCountWrong ? [`${kept.length} milestones for "${o.goal.text}"`] : []),
        ...kept.filter(m => subjects.has(nameKey(m.name))).map(m => `milestone "${m.name}" is named after a subject`),
      ]
    },
  },
  {
    id: 'milestone-size',
    reads: 'facts',
    opportunity: hasCall,
    property: 15,
    text: `A milestone the call read marked too big still has more than ${MILESTONE_SUBJECTS} subjects after the step only when none of them is open.`,
    failures: ({ result, before }) => {
      const o = result.session.ledger.overview
      if (!o) return []
      const read = tooBigMilestones(before.overview)
      return milestonesOf(o)
        .filter(m => read.has(m.id) && isOpen(m))
        .flatMap(m => {
          const work = o.subjects.filter(s => s.status !== 'dropped' && o.serves[s.id] === m.id)
          const isStillTooBig = work.length > MILESTONE_SUBJECTS && work.some(isOpen)
          return isStillTooBig ? [`"${m.name}" serves ${work.length} subjects`] : []
        })
    },
    key: failure => failure.slice(0, failure.lastIndexOf(' serves ')),
  },
  {
    id: 'milestone-next',
    reads: 'facts',
    opportunity: ctx => hasCall(ctx) && ctx.result.facts.goal?.next !== undefined,
    property: 15,
    text: 'The milestone that reads next is the queued one the facts say the plan takes up next.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const fact = result.facts.goal?.milestones.find(m => m.id === result.facts.goal?.next)
      if (!o?.goal || o.goal.isAwaitingMilestones || fact === undefined) return []
      const next = milestonePath(milestonesOf(o).map(m => withStatusOfWork(m, o))).find(
        s => s.place === 'next',
      )?.milestone
      if (next === undefined) return [`no milestone reads next, and ${fact.name} comes next`]
      return factPattern(fact.match).test(next.name) ? [] : [`"${next.name}" reads next, and ${fact.name} comes next`]
    },
    key: failure => failure.slice(failure.lastIndexOf(', and ')),
  },
  {
    id: 'serves-linked',
    reads: 'facts',
    opportunity: ctx =>
      hasCall(ctx) &&
      (ctx.result.facts.goal != null || ctx.result.facts.goalClear != null || ctx.before.overview?.goal != null) &&
      ctx.result.facts.pieces.some(p => p.serves !== undefined) &&
      (isAnswerWritten(ctx.result) ||
        ctx.result.facts.changed.length > 0 ||
        ctx.before.overview?.goal?.isAwaitingMilestones === true),
    property: 16,
    text: 'Each subject the facts say what it serves is linked: one the goal needs to the milestone it serves, and one it does not need to no milestone. A piece with a second right link may take either, and `some` there takes any milestone, as for work whose outcome no milestone names.',
    failures: ({ step, result }) => {
      const o = result.session.ledger.overview
      if (!o?.goal || o.goal.isAwaitingMilestones) return []
      const liveMilestones = milestonesOf(o).filter(m => m.status !== 'dropped')
      const goalFacts = result.facts.goal?.milestones ?? []
      const namedIdsFor = (m: MilestoneFact): string[] => {
        const others = goalFacts.filter(x => x.id !== m.id).map(x => x.match)
        return rowsNamed(liveMilestones, m.match, others).map(x => x.id)
      }
      return result.facts.pieces.flatMap(p =>
        p.serves === undefined
          ? []
          : subjectsFor(p, result.facts.pieces, o)
              .filter(isOpen)
              .flatMap(s => {
                const link = o.serves[s.id]
                const target = link === 'none' ? null : (liveMilestones.find(m => m.id === link) ?? null)
                const isLive = link === 'none' || target !== null
                if (!isLive) return step.call ? [`${label(s)} is not linked`] : []
                const allowed = [p.serves, p.servesAlso].filter((x): x is string => x !== undefined)
                const isNoneRight = allowed.includes('none')
                const isMilestoneRight = allowed.some(x => x !== 'none')
                if (!isNoneRight && link === 'none')
                  return [`${label(s)} is linked to no milestone, and the goal needs it`]
                if (!isMilestoneRight && link !== 'none')
                  return [`${label(s)} serves a milestone, and the goal does not need it`]
                if (target === null || allowed.includes('some')) return []
                const allowedFacts = goalFacts.filter(m => allowed.includes(m.id))
                if (allowedFacts.length === 0) return []
                const allowedNamed = new Set(allowedFacts.flatMap(namedIdsFor))
                if (allowedNamed.size > 0 && !allowedNamed.has(target.id))
                  return [`${label(s)} serves "${target.name}", not ${allowedFacts.map(m => m.name).join(' or ')}`]
                return []
              }),
      )
    },
    key: stripRowText,
  },
]
