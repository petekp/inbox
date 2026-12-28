import type { Decision, Milestone, SessionStatus, StepLine, Subject } from '../../types'
import type { Op } from './status'
import {
  clipWords,
  DECIDED_KEPT,
  hasSameWords,
  isOpen,
  NAME_KEPT,
  NL,
  STEP_NEXT_KEPT,
  TEXT_KEPT,
  WHO_KEPT,
} from './status-limits'

const AGENT = /^(?:the\s+)?agent$/i
const PERSON = /^(?:the\s+)?(?:person|user|you)$/i
const EMPTY_FIELD = /^(?:[-–—?]|none|nothing|n\/a)?$/i
const AND = /\s*(?:&|\/|\band\b)\s*/i

const isAgentOrPerson = (who: string) => AGENT.test(who) || PERSON.test(who)

/** The parts of "person and agent", or the whole name when a side is someone else, as in "Harbor and Sons". */
function eachOf(who: string): string[] {
  const sides = who.split(AND)

  return sides.every(isAgentOrPerson) ? sides : [who]
}

/** Who has a step, in the order they act: `agent`, `person`, or the name of someone outside the session. */
function stepWho(field: string): string[] {
  return field
    .split(/\s*,\s*(?:then\s+)?|\s+then\s+/i)
    .map(who => who.trim())
    .filter(who => !EMPTY_FIELD.test(who) && !/^both$/i.test(who))
    .flatMap(eachOf)
    .map(who => (AGENT.test(who) ? 'agent' : PERSON.test(who) ? 'person' : clipWords(who, WHO_KEPT)))
    .filter((who, n, all) => who !== all[n - 1])
}

/** Saves a STEP line on its open milestone at `now`. */
export function writeStep(m: Milestone, op: Extract<Op, { kind: 'step' }>, now: number): void {
  if (!isOpen(m) || EMPTY_FIELD.test(op.work)) return
  m.step = {
    who: stepWho(op.who),
    work: clipWords(op.work, NAME_KEPT),
    next: EMPTY_FIELD.test(op.next) ? '' : clipWords(op.next, STEP_NEXT_KEPT),
    at: now,
  }
}

/** What is left of `m`, or null when it is closed, has no STEP line, or changed after its line was written. */
export function stepOf(m: Milestone): StepLine | null {
  const isCurrent = m.step !== undefined && m.step.at >= m.changedAt

  return isCurrent && isOpen(m) ? (m.step ?? null) : null
}

/** Saves what must still happen before the person has the finished work `w`, or that they have it when `needs` is empty. Returns whether that changed. */
export function writeStillNeeds(w: Subject | Milestone, needs = ''): boolean {
  const before = w.stillNeeds ?? ''
  const after = EMPTY_FIELD.test(needs) ? '' : clipWords(needs, TEXT_KEPT)
  if (hasSameWords(before, after)) return false
  if (after === '') delete w.stillNeeds
  else w.stillNeeds = after

  return true
}

/** The finished work the person does not have yet, with what must still happen. */
export function notInYet(o: SessionStatus): { id: string; name: string; stillNeeds: string }[] {
  const subjects = o.subjects.filter(s => s.into === null)

  return [...subjects, ...o.milestones].flatMap(({ id, name, status, stillNeeds }) =>
    status === 'done' && stillNeeds ? [{ id, name, stillNeeds }] : [],
  )
}

/** The choices the agent made alone with the one `op` gives, the newest `DECIDED_KEPT`. One already kept in the same words stays as it was. */
export function withDecision(kept: readonly Decision[], op: Extract<Op, { kind: 'decided' }>, now: number): Decision[] {
  const what = clipWords(op.what, STEP_NEXT_KEPT)
  const isKept = kept.some(d => hasSameWords(d.what, what))
  if (isKept) return [...kept]

  return [...kept, { at: now, what, why: EMPTY_FIELD.test(op.why) ? '' : clipWords(op.why, STEP_NEXT_KEPT) }].slice(
    -DECIDED_KEPT,
  )
}

/** The input blocks for the steps left, the finished work the person lacks, and the choices already written. */
export function stepBlocks(o: SessionStatus | null): string[] {
  if (o === null) return []
  const hasSteps = o.goal !== null && !o.goal.isAwaitingMilestones
  const steps = (hasSteps ? o.milestones : []).filter(isOpen).map(m => {
    const step = stepOf(m)
    return step === null
      ? `${m.id} | ?`
      : [m.id, step.who.join(', then ') || '-', step.work, step.next || '-'].join(' | ')
  })
  const notIn = notInYet(o).map(w => [w.id, w.name, w.stillNeeds].join(' | '))
  const choices = (o.decided ?? []).map(d => `${d.what} | ${d.why || '-'}`)
  const block = (tag: string, lines: string[]) =>
    lines.length === 0 ? [] : [`<${tag}>${NL}${lines.join(NL)}${NL}</${tag}>`]

  return [...block('steps', steps), ...block('not-in', notIn), ...block('decided', choices)]
}
