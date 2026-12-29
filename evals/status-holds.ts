import { heldToneOf, SUBJECT_MARKS, WAITS_ON_YOU_MARK } from '../core/view/help'
import { hasAgentPlan } from '../core/domain/status-agent-plan'
import { advancesMetGoal, agentPlanLeftFor, isGoalMet } from '../core/domain/status-goal-gate'
import { findMilestone, restatesGoal } from '../core/domain/status-goal-ops'
import { isNumberOnly, isOpen } from '../core/domain/status-limits'
import type { Op } from '../core/domain/status'
import type { MilestoneRow } from '../core/view/status-goal-page'
import type { StatusPage, StatusRow } from '../core/view/status-page'
import { FINISHED_ID, MORE_OPEN_ID } from '../core/view/status-work-folds'
import type { SessionStatus } from '../types'
import { renderedPageFailures } from './status-page-hold'
import { isMetByAnswer } from './status-rule-helpers'
import type { Rule } from './status-rules'

/** A hold the code keeps. It reads the page and the saved Status at every step, and counts toward no rate. */
const hold = (r: Pick<Rule, 'id' | 'property' | 'text' | 'failures'>): Rule => ({
  ...r,
  reads: 'facts',
  opportunity: () => false,
  isHold: true,
})

/** The id of the saved milestone a page milestone draws, which is not the row's own id when a subject is drawn in its place. */
const savedMilestoneId = (serves: Record<string, string>, row: MilestoneRow) =>
  row.subject ? (serves[row.id] ?? row.id) : row.id

const FINISHED_MARKS = [SUBJECT_MARKS.done.mark, SUBJECT_MARKS.dropped.mark]

/** The rows behind the page's line `id` that folds work, or none while no line draws. */
const rowsFoldedIn = (page: StatusPage, id: string) =>
  page.rows.flatMap(r => (r.kind === 'work-fold' && r.id === id ? r.rows : []))

/** Whether `op` closes the milestone `id` itself, as a DONE line for it or a MILESTONE line that names it done. */
function closesMilestone(op: Op, id: string, before: SessionStatus): boolean {
  if (op.kind === 'done') return findMilestone(before, op.ref)?.id === id
  return op.kind === 'milestone' && op.status === 'done' && findMilestone(before, op.name)?.id === id
}

/** The holds the code keeps, checked at every step of every run. Any failure blocks. */
export const HOLD_RULES: Rule[] = [
  hold({
    id: 'no-number-names',
    property: 6,
    text: 'No open subject and no head is named only by a PR or issue number.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const names = [...(o?.subjects ?? []).filter(isOpen).map(s => s.name), ...(o?.head ? [o.head.title] : [])]
      return names.filter(isNumberOnly).map(name => `named by a number: "${name}"`)
    },
  }),
  hold({
    id: 'typed-goal-kept',
    property: 14,
    text: 'A typed goal that is not met, with linked work still open, changes only on a press or when the same answer meets it.',
    failures: ({ step, result, before }) => {
      const o = before.overview
      const g = o?.goal
      if (!o || !g || g.source !== 'typed' || g.metAt !== null) return []
      const isWorkOpen = o.subjects.some(s => isOpen(s) && o.milestones.some(m => m.id === o.serves[s.id]))
      const now = result.session.ledger.overview?.goal?.text ?? null
      const isPressed = [...(step.events ?? []), ...(step.eventsDuringCall ?? [])].some(e => 'press' in e)
      if (isPressed || isMetByAnswer(result, o)) return []
      return isWorkOpen && now !== g.text ? [`the typed goal "${g.text}" went to "${now}" with no press`] : []
    },
  }),
  hold({
    id: 'agent-milestones-kept',
    property: 15,
    text: 'A Status call leaves the goal and the names, order and number of the milestones the agent set, until the work has left them.',
    failures: ({ step, result, before }) => {
      const o = before.overview
      const after = result.session.ledger.overview
      if (!o?.goal || !hasAgentPlan(o) || isGoalMet(o)) return []
      const isPressed = [...(step.events ?? []), ...(step.eventsDuringCall ?? [])].some(e => 'press' in e)
      const isLeft = agentPlanLeftFor(o, result.now) !== null
      if (isPressed || isLeft) return []
      const planOf = (s: SessionStatus | null) =>
        [s?.goal?.text, ...(s?.milestones ?? []).filter(m => m.status !== 'dropped').map(m => m.name)].join(' > ')
      return planOf(after) === planOf(o) ? [] : [`the agent's "${planOf(o)}" went to "${planOf(after)}"`]
    },
  }),
  hold({
    id: 'goal-not-repeated',
    property: 14,
    text: 'A goal set with no press restates neither the goal before it nor a goal the person removed.',
    failures: ({ step, result, before }) => {
      const was = before.overview?.goal ?? null
      const o = result.session.ledger.overview
      const g = o?.goal
      const isPressed = [...(step.events ?? []), ...(step.eventsDuringCall ?? [])].some(e => 'press' in e)
      if (!o || !g || isPressed || g.setAt === was?.setAt) return []
      const wasOverview = before.overview
      const isAdvanced =
        was !== null &&
        wasOverview !== null &&
        (isGoalMet(wasOverview) || isMetByAnswer(result, wasOverview)) &&
        advancesMetGoal(was, wasOverview.milestones, g.text, o.milestones)
      const isGoal = was !== null && restatesGoal(g.text, was.text) && !isAdvanced
      const isRemoved = o.removedGoals.some(key => restatesGoal(g.text, key))
      return isGoal || isRemoved ? [`set "${g.text}" again`] : []
    },
  }),
  hold({
    id: 'met-follows',
    property: 15,
    text: 'The goal shows met exactly while every milestone that is not dropped is done.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      const shown = result.page.goal
      if (!o?.goal || !shown) return []
      const kept = o.milestones.filter(m => m.status !== 'dropped')
      const isMet = !o.goal.isAwaitingMilestones && kept.length > 0 && kept.every(m => m.status === 'done')
      if (shown.isMet === isMet) return []
      return [
        shown.isMet ? 'the goal shows met with a milestone open' : 'every milestone is done and the goal is not met',
      ]
    },
  }),
  hold({
    id: 'work-closed-milestone-text',
    property: 15,
    text: 'A milestone that closes because its linked work closed, with no line of the answer closing it, shows no text.',
    failures: ({ result, before }) => {
      const o = result.session.ledger.overview
      const was = before.overview
      if (!o || !was) return []
      const answer = result.calls.find(c => c.kind === 'status')?.appliedStatus
      const ops = answer?.kind === 'ops' ? answer.ops : []
      const wasOpen = (id: string) => was.milestones.some(x => x.id === id && isOpen(x))
      return o.milestones
        .filter(m => m.status === 'done' && m.text.trim() !== '' && wasOpen(m.id))
        .filter(m => !ops.some(op => closesMilestone(op, m.id, was)))
        .map(m => `"${m.name}" closed with its work and still reads "${m.text}"`)
    },
  }),
  hold({
    id: 'held-milestone',
    property: 15,
    text: 'A milestone draws its mark in a held color exactly while it is open and an open ask holds it up, itself or through a subject that serves it: the needs-you color while an open question does, else the tasks color.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      if (!o) return []
      return (result.page.goal?.milestones ?? []).flatMap(row => {
        const m = o.milestones.find(x => x.id === savedMilestoneId(o.serves, row))
        if (!m) return [`"${row.name}" is drawn with no saved milestone`]
        const serving = Object.keys(o.serves).filter(id => o.serves[id] === m.id)
        const holds = result.session.ledger.items.filter(i => {
          const to = o.askSubjects[i.id] ?? []
          return to.some(id => id === m.id || serving.includes(id))
        })
        const isHeld = isOpen(m) && holds.length > 0
        const drawnHeldTone = row.tone === 'needsYou' || row.tone === 'tasks' ? row.tone : null
        const heldTone = isHeld ? heldToneOf(holds.map(i => i.kind)) : null
        if (drawnHeldTone === heldTone) return []
        return [
          heldTone === null
            ? `"${m.name}" draws in the ${drawnHeldTone} color with no open ask`
            : `"${m.name}" is held and draws in ${drawnHeldTone ?? 'no held color'} where its asks give ${heldTone}`,
        ]
      })
    },
  }),
  hold({
    id: 'held-milestone-open',
    property: 15,
    text: 'A milestone an open ask holds up, itself or through a subject that serves it, is not done.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      if (!o?.goal || o.goal.isAwaitingMilestones) return []
      const isHeld = (id: string) => {
        const ids = new Set([id, ...Object.keys(o.serves).filter(s => o.serves[s] === id)])
        return result.session.ledger.items.some(i => (o.askSubjects[i.id] ?? []).some(to => ids.has(to)))
      }
      return o.milestones
        .filter(m => m.status === 'done' && isHeld(m.id))
        .map(m => `"${m.name}" is done while an open ask holds it up`)
    },
  }),
  hold({
    id: 'folded-work-waits-on-nobody',
    property: 16,
    text: 'The line that folds open work hides nothing that waits on the person, and no work an open milestone needs.',
    failures: ({ result }) => {
      const o = result.session.ledger.overview
      if (!o) return []
      const folded = rowsFoldedIn(result.page, MORE_OPEN_ID)
      const pathIds = new Set((result.page.goal?.milestones ?? []).map(m => savedMilestoneId(o.serves, m)))
      return folded.flatMap(r => {
        if (r.kind === 'child')
          return r.mark === WAITS_ON_YOU_MARK.mark ? [`the delegate "${r.name}" waits on the person`] : []
        if (r.kind !== 'subject') return []
        const isNeeded = pathIds.has(o.serves[r.id] ?? '')
        return [
          ...(r.ask ? [`"${r.name}" is folded away while an open ask holds it up`] : []),
          ...(r.mark === WAITS_ON_YOU_MARK.mark
            ? [`"${r.name}" is folded away while its delegate waits on the person`]
            : []),
          ...(isNeeded ? [`"${r.name}" is folded away, and an open milestone needs it`] : []),
        ]
      })
    },
  }),
  hold({
    id: 'finished-work-folded',
    property: 16,
    text: 'While a goal is open, finished work sits after all open work and in one line, unless it is a single row.',
    failures: ({ result }) => {
      const g = result.page.goal
      if (!g || g.isMet) return []
      const isFinished = (r: StatusRow) =>
        (r.kind === 'subject' || r.kind === 'child') && FINISHED_MARKS.includes(r.mark)
      const onPath = g.milestones.flatMap(m => m.rows).filter(isFinished)
      const listed = result.page.rows.filter(r => r.depth === 0)
      const loose = listed.filter(isFinished)
      const isFinishedPart = (r: StatusRow) => isFinished(r) || (r.kind === 'work-fold' && r.id === FINISHED_ID)
      const openAfter = listed.slice(listed.findIndex(isFinishedPart)).filter(r => !isFinishedPart(r))
      const hasOpenAfter = listed.some(isFinishedPart) && openAfter.length > 0
      return [
        ...(onPath.length > 0 ? [`${onPath.length} finished rows sit under an open milestone`] : []),
        ...(loose.length > 1 ? [`${loose.length} finished rows sit outside the line that folds them`] : []),
        ...(hasOpenAfter ? [`${openAfter.length} open rows sit after finished work`] : []),
      ]
    },
  }),
  hold({
    id: 'rendered-page',
    property: 15,
    text: 'The rendered Status page matches saved state: eligible parents, oldest-question ask selection, 1-to-many asks, 3-child cap, subject-in-place, idle marks, held tones, and met milestones fold.',
    failures: ({ result }) => renderedPageFailures(result.session, result.page, result.now),
  }),
]
