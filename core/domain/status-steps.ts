import type { Decision, Milestone, SessionStatus, StepLine, Subject } from '../../types'
import type { Op, StatusAnswer } from './status'
import { hasSameWords } from './status-goal-ops'
import { clipWords, DECIDED_KEPT, isOpen, NAME_KEPT, NL, STEP_NEXT_KEPT, TEXT_KEPT, WHO_KEPT } from './status-limits'

const AGENT = /^(?:the\s+)?agent$/i
const PERSON = /^(?:the\s+)?(?:person|user|you)$/i
const NOBODY = /^[-?]?$/

/** Who has a step, in the order they act: `agent`, `person`, or the name of someone outside the session. */
export function stepWho(field: string): string[] {
  return field
    .split(/\s*,\s*(?:then\s+)?|\s+then\s+/i)
    .map(who => who.trim())
    .filter(who => !NOBODY.test(who))
    .map(who => (AGENT.test(who) ? 'agent' : PERSON.test(who) ? 'person' : clipWords(who, WHO_KEPT)))
    .filter((who, n, all) => who !== all[n - 1])
}

/** Saves a STEP line on its open milestone at `now`. */
export function writeStep(m: Milestone, op: Extract<Op, { kind: 'step' }>, now: number): void {
  if (!isOpen(m)) return
  m.step = {
    who: stepWho(op.who),
    work: clipWords(op.work, NAME_KEPT),
    next: clipWords(op.next, STEP_NEXT_KEPT),
    at: now,
  }
}

/** What is left of `m`, or null when it is closed, has no STEP line, or changed after its line was written. */
export function stepOf(m: Milestone): StepLine | null {
  const isCurrent = m.step !== undefined && m.step.at >= m.changedAt

  return isCurrent && isOpen(m) ? (m.step ?? null) : null
}

/** Saves what must still happen before the person has the finished work `w`, or that they have it when `needs` is empty. */
export function writeStillNeeds(w: Subject | Milestone, needs: string, now: number): void {
  const before = w.stillNeeds ?? ''
  const after = NOBODY.test(needs) ? '' : clipWords(needs, TEXT_KEPT)
  if (hasSameWords(before, after)) return
  if (after === '') delete w.stillNeeds
  else w.stillNeeds = after
  w.changedAt = now
}

/** The finished work the person does not have yet, with what must still happen. */
export function notInYet(o: SessionStatus): { id: string; name: string; stillNeeds: string }[] {
  const subjects = o.subjects.filter(s => s.into === null)

  return [...subjects, ...o.milestones].flatMap(({ id, name, status, stillNeeds }) =>
    status === 'done' && stillNeeds ? [{ id, name, stillNeeds }] : [],
  )
}

/** The choices the agent made alone after `answer`, the newest `DECIDED_KEPT`. One already kept in the same words stays as it was. */
export function withDecisions(kept: readonly Decision[], answer: StatusAnswer, now: number): Decision[] {
  const written = answer.kind === 'ops' ? answer.ops : []
  const all = written.reduce<Decision[]>((list, op) => {
    if (op.kind !== 'decided' || list.some(d => hasSameWords(d.what, op.what))) return list
    return [...list, { at: now, what: clipWords(op.what, STEP_NEXT_KEPT), why: clipWords(op.why, STEP_NEXT_KEPT) }]
  }, [...kept])

  return all.slice(-DECIDED_KEPT)
}

/** The input blocks for the steps left, the finished work the person lacks, and the choices already written. */
export function stepBlocks(o: SessionStatus | null, decided: readonly Decision[]): string[] {
  const hasSteps = o !== null && o.goal !== null && !o.goal.isAwaitingMilestones
  const steps = (hasSteps ? o.milestones : []).filter(isOpen).map(m => {
    const step = stepOf(m)
    return step === null ? `${m.id} | ?` : [m.id, step.who.join(', then ') || '-', step.work, step.next || '-'].join(' | ')
  })
  const notIn = o === null ? [] : notInYet(o).map(w => [w.id, w.name, w.stillNeeds].join(' | '))
  const choices = decided.map(d => `${d.what} | ${d.why || '-'}`)
  const block = (tag: string, lines: string[]) =>
    lines.length === 0 ? [] : [`<${tag}>${NL}${lines.join(NL)}${NL}</${tag}>`]

  return [...block('steps', steps), ...block('not-in', notIn), ...block('decided', choices)]
}
