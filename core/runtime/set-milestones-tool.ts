import type { Ledger, Milestone, PrViews, SessionStatus } from '../../types'
import { MILESTONES_LIMITS, tooLongText } from '../domain/field-limits'
import type { Host } from '../domain/model-text'
import { AGENT_STATUSES, withAgentGoal } from '../domain/status-agent-goal'
import type { AgentGoalRefusal, AgentMilestone } from '../domain/status-agent-goal'
import { milestoneLines, withoutAgentToldLeft } from '../domain/status-agent-plan'
import { withChangeNoted } from '../domain/status-freshness'
import { AGENT_MILESTONES_MAX, EMPTY_SESSION_STATUS, isOpen, MILESTONES_MIN } from '../domain/status-limits'
import { holdingPrRefs, openStatusPrs } from '../domain/status-prs'
import { NO_TOOL_FILES } from '../domain/tool-files'
import type { ToolFiles } from '../domain/tool-files'
import { namesResult, readResult, withReadResult } from './goal-result-field'
import { type ToolAnswer, trimmed, unchanged } from './tool-answer'

export function milestonesDescription(host: Host): string {
  return `Set this session's goal and its milestones, in order, as the user sees them in ${host.statusIn}. Call it when the user asks to set or change the goal, the milestones or the phases shown there, and when they approve a plan with phases: send one milestone for each phase, in that turn. Do not call it for the steps of your own work, or to report progress, since the inbox marks each milestone as the work goes. Each call sends the whole list. To rename, add, reorder or drop milestones later, send the list again with the ids from the last answer, so each one keeps its state and its work. The answer lists what the user sees now. In a session that coordinates others, it sets that session's own goal.

Call it also when you finish something the user can open, such as a page, an app or a file, whoever set the goal, and also when none is set yet: give open, and picture when you have a screenshot, and leave goal and milestones out. Once the goal is met, the user sees the picture under it, and one press opens a page or a file, or shows an app, a program or a folder in Finder. Call it again when its address changes.`
}

/** What a subagent's call reads. It changes nothing, since a subagent knows only its own part of the plan. */
export const SUBAGENT_REFUSED =
  "Not set: only the main agent sets this session's goal and milestones. Put the change in your report to the main agent."

const oneLine = (value: unknown): string => trimmed(value).replace(/\s+/g, ' ')

const quoted = (milestones: readonly Pick<Milestone, 'name'>[]): string => milestones.map(m => `"${m.name}"`).join(', ')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The milestones of a call, or a sentence that says what to fix. */
function milestonesOf(value: unknown): AgentMilestone[] | string {
  if (!Array.isArray(value)) return 'give milestones, the whole list in order.'
  if (value.length < MILESTONES_MIN)
    return `a goal needs ${MILESTONES_MIN} to ${AGENT_MILESTONES_MAX} milestones, and this list has ${value.length}.`
  if (value.length > AGENT_MILESTONES_MAX)
    return `the list has ${value.length} milestones, and the user's page shows at most ${AGENT_MILESTONES_MAX}. Group phases that belong together under one milestone, and send the list again.`
  const milestones: AgentMilestone[] = []
  for (const [at, entry] of value.entries()) {
    const fields = isRecord(entry) ? entry : {}
    const name = oneLine(fields.name)
    if (name === '') return `milestone ${at + 1} has no name.`
    const tooLong = tooLongText({ name }, MILESTONES_LIMITS, ['name'])
    if (tooLong) return `milestone ${at + 1}: ${tooLong}`
    const given = trimmed(fields.status)
    const status = AGENT_STATUSES.find(s => s === given) ?? null
    if (given !== '' && status === null)
      return `"${name}" has the status "${given}". Give ${AGENT_STATUSES.join(', ')}, or leave it out.`
    milestones.push({ id: trimmed(fields.id) || null, name, status })
  }
  const isRepeated = (key: (m: AgentMilestone) => string | null) => (m: AgentMilestone, at: number) =>
    key(m) !== null && milestones.findIndex(x => key(x) === key(m)) !== at
  const repeated =
    milestones.find(isRepeated(m => m.id)) ?? milestones.find(isRepeated(m => m.name.toLowerCase())) ?? null

  return repeated ? `"${repeated.name}" repeats the id or name of another milestone in the list.` : milestones
}

function leftOutText(milestones: readonly Milestone[], isSameList: boolean): string {
  const isOne = milestones.length === 1
  const again = isSameList ? `with ${isOne ? 'it' : 'them'}` : `with ${isOne ? 'its id' : 'their ids'}`

  return `Not set: the list leaves out ${quoted(milestones)}, which ${isOne ? 'is' : 'are'} done, under way or linked to work. Send the list again ${again}, or put ${isOne ? 'its id' : 'their ids'} in remove. The user sees:`
}

function refusalText(o: SessionStatus, refusal: AgentGoalRefusal): string {
  switch (refusal.why) {
    case 'no-goal':
      return 'Not set: this session has no goal yet. Give goal as well.'
    case 'typed':
      return `Not set: the user typed the goal "${o.goal?.text ?? ''}", so its words are theirs. Leave goal out to set these milestones under it. Set user_asked only when the user asked you to change that goal, not when they approved a plan.`
    case 'removed':
      return refusal.isSameGoal
        ? 'Not set: the user removed this goal. Set user_asked only when they asked to have it back.'
        : 'Not set: the user removed the goal, and no other takes its place until the work changes. Set user_asked only when they asked for this one.'
    case 'unknown-id':
      return [
        `Not set: no milestone has the id ${refusal.ids.join(' or ')}. Leave id out for a new one. The user sees:`,
        ...milestoneLines(o),
      ].join('\n')
    case 'left-out':
      return [leftOutText(refusal.milestones, refusal.isSameList), ...milestoneLines(o)].join('\n')
  }
}

/**
 * The ledger after a refused call. An agent that tried did not leave its milestones alone, so this turn's end releases
 * none, and the next prompt says again that the work left them.
 */
function withRefusalNoted(ledger: Ledger): Ledger {
  const o = ledger.overview

  return o?.goal?.isAgentToldLeft === true ? { ...ledger, overview: withoutAgentToldLeft(o) } : ledger
}

/**
 * Sets the goal and its milestones from a `set_milestones` call, as `withAgentGoal` says, and what the work made, and
 * answers with what the page shows. A call that gives only what the work made changes nothing else. `files` are what the
 * host found on this computer for the call.
 */
export function setMilestones(
  host: Host,
  ledger: Ledger,
  input: Record<string, unknown>,
  now: number,
  prViews: Pick<PrViews, 'views' | 'branchRef'>,
  files: ToolFiles = NO_TOOL_FILES,
): ToolAnswer {
  const o = ledger.overview ?? EMPTY_SESSION_STATUS
  const refused = (text: string) => unchanged(withRefusalNoted(ledger), text)
  const goal = oneLine(input.goal)
  const hasList = Array.isArray(input.milestones) ? input.milestones.length > 0 : input.milestones !== undefined
  if (namesResult(input) && goal === '' && !hasList) {
    const given = readResult(input, o, files, now)
    if (typeof given === 'string') return refused(`Not set: ${given}`)
    const { next, text } = withReadResult(o, given)

    return {
      ledger: { ...ledger, overview: next },
      result: `Set. ${text}`,
      personLine: given.result ? `To open: ${given.result.open}` : 'Nothing to open',
    }
  }
  const tooLong = tooLongText({ goal }, MILESTONES_LIMITS, ['goal'])
  if (tooLong) return refused(`Not set: ${tooLong}`)
  const milestones = milestonesOf(input.milestones)
  if (typeof milestones === 'string') return refused(`Not set: ${milestones}`)
  const remove = new Set(Array.isArray(input.remove) ? input.remove.map(trimmed).filter(Boolean) : [])
  const both = milestones.find(m => m.id !== null && remove.has(m.id))
  if (both) return refused(`Not set: "${both.name}" is both in the list and in remove.`)

  const askIds = new Set(ledger.items.map(i => i.id))
  const prRefs = holdingPrRefs({ open: openStatusPrs({ ledger, prViews }), ended: new Set() })
  const call = {
    goal: goal || null,
    milestones,
    remove,
    isUserAsked: input.user_asked === true,
    isCallerUnknown: !host.tellsSubagentCalls,
  }
  const planned = withAgentGoal(o, call, now, askIds, prRefs)
  if ('why' in planned) return refused(refusalText(o, planned))
  const given = namesResult(input) ? readResult(input, planned, files, now) : null
  if (typeof given === 'string') return refused(`Not set: ${given}`)
  const made = given && withReadResult(planned, given)
  const next = made?.next ?? planned

  const shown = new Set(next.milestones.filter(m => m.status !== 'dropped').map(m => m.id))
  const dropped = o.milestones.filter(m => m.status !== 'dropped' && !shown.has(m.id))
  const heldOpen = next.milestones.filter((m, at) => milestones[at]?.status === 'done' && isOpen(m))
  const text = next.goal?.text ?? ''

  return {
    ledger: { ...ledger, overview: withChangeNoted(o, next, false, now) },
    result: [
      `Set. The user now sees this in ${host.statusIn}. Never write an id in a reply.`,
      `Goal: ${text}`,
      ...milestoneLines(next),
      ...(dropped.length > 0 ? [`Dropped: ${quoted(dropped)}.`] : []),
      ...(heldOpen.length > 0
        ? [`Still open, since an open question, task or pull request holds it up: ${quoted(heldOpen)}.`]
        : []),
      ...(made ? [made.text] : []),
    ].join('\n'),
    personLine: `Goal: ${text}, ${milestones.length} milestones`,
  }
}
