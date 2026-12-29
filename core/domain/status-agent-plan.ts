import type { Milestone, SessionStatus } from '../../types'
import { type Host } from './model-text'
import type { Op } from './status'
import { NL, stems } from './status-limits'
import { duration } from './text'

/** Whether the agent set the goal's milestones and holds them, also once the goal is met. */
export const isSetByAgent = (o: SessionStatus): boolean => o.goal?.agentSetAt !== undefined

/** Whether the milestones are the agent's own, under a goal that is not met. The Status call then only marks their progress. */
export const hasAgentPlan = (o: SessionStatus): boolean => isSetByAgent(o) && o.goal?.metAt === null

/**
 * Whether only the agent may make this change to milestone `m`: drop it before the goal is met, bring it back once it is
 * dropped, or open it again after the agent gave it as done.
 */
export function isAgentsChange(o: SessionStatus, m: Milestone, kind: Op['kind']): boolean {
  const isReopened = kind === 'set' && m.status === 'done' && m.isDoneByAgent === true

  const isDroppedEarly = kind === 'drop' && hasAgentPlan(o)

  return isSetByAgent(o) && (m.status === 'dropped' || isReopened || isDroppedEarly)
}

const STATUS_WORDS: Record<Milestone['status'], string> = {
  done: 'done',
  working: 'working',
  queued: 'queued',
  'waits-on-other': 'waiting on someone outside this session',
  dropped: 'dropped',
}

/** The milestones the person sees, each with the id `set_milestones` takes, as the agent reads them. */
export const milestoneLines = (o: SessionStatus): string[] =>
  o.milestones.filter(m => m.status !== 'dropped').map(m => `- ${m.id}: ${m.name} (${STATUS_WORDS[m.status]})`)

/** What the agent reads once, beside a prompt, when the work left the milestones it set `leftFor` ms ago. */
export function planLeftText(host: Host, o: SessionStatus, leftFor: number): string {
  return [
    `inbox: the milestones you set in ${host.statusIn} look out of date. No work has moved them for ${duration(leftFor)}, and later work served something else.`,
    `Goal: ${o.goal?.text ?? ''}`,
    ...milestoneLines(o),
    `If the plan changed, set the goal and milestones it has now with ${host.milestonesTool}. If it still stands, send the same list. Otherwise the inbox updates them from the work after this turn.`,
  ].join(NL)
}

/** The line under the goal that tells the Status call the milestones are the agent's, or null once the goal is met. */
export const agentPlanLine = (o: SessionStatus): string | null =>
  hasAgentPlan(o)
    ? 'The agent set these milestones as its plan, so they keep their names, order and number. Mark their progress with SET, DONE, STEP and SERVES. MILESTONE for another one, DROP, NEXT, GOAL and RETIRE change nothing until the goal is met.'
    : null

/** Two goals share more than this part of the shorter one's words, as stems, when one edits the other. */
const EDIT_SHARE = 0.5

/**
 * Whether `typed` edits the words of the goal `text`, as "Notes 3.0 live" does "Notes 3.0 in the store". One that
 * gives a number in place of the goal's, as "Notes 3.1 live", is another goal.
 */
export function isGoalEdit(text: string, typed: string): boolean {
  const [before, after] = [stems(text), stems(typed)]
  const shared = [...after].filter(w => before.has(w)).length
  const hasNumberOnlyIn = (own: ReadonlySet<string>, other: ReadonlySet<string>) =>
    [...own].some(w => /\d/.test(w) && !other.has(w))
  const isOtherNumber = hasNumberOnlyIn(after, before) && hasNumberOnlyIn(before, after)

  return shared > EDIT_SHARE * Math.min(before.size, after.size) && !isOtherNumber
}

/** `o` with the goal marked, once the agent has read that the work left the milestones it set. */
export const withAgentToldLeft = (o: SessionStatus): SessionStatus =>
  o.goal === null ? o : { ...o, goal: { ...o.goal, isAgentToldLeft: true } }

/** `o` with the goal no longer marked, so the agent reads the note again when the work is still away at the next prompt. */
export function withoutAgentToldLeft(o: SessionStatus): SessionStatus {
  if (o.goal?.isAgentToldLeft !== true) return o
  const { isAgentToldLeft: _, ...goal } = o.goal

  return { ...o, goal }
}
