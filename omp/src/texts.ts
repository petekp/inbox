import { AGENT_NAMES } from '../../core/domain/client-features'
import type { Host } from '../../core/domain/model-text'
import type { AgentTool } from '../../core/runtime/tools'

export const OMP: Host = {
  agent: AGENT_NAMES.omp,
  surface: 'the /inbox panel',
  band: 'a band above their prompt',
  findingsIn: 'the Finds tab of the /inbox panel',
  prsIn: 'the PRs tab of the /inbox panel',
  statusIn: 'the Status tab of the /inbox panel',
  recordTool: 'record',
  closeTool: 'close',
  milestonesTool: 'set_milestones',
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  askRules:
    'Leave out a step outside the task, such as a commit nobody asked for, and say in your reply that you have not taken it. The user can always type their own answer, so never add an option such as "Other" that asks them to.',
  needsPlanRule: false,
  tellsSubagentCalls: true,
  tellsLostAnswers: true,
  intro:
    "The inbox extension shows the user what waits on them: your open questions and the tasks only they can do, in the /inbox panel, and your findings, in the panel's Finds tab. A band above their prompt shows only counts: one for your questions and their tasks together, one for your findings, and one for their PRs that wait on them.",
}

/** The names omp shows for the inbox's tools. */
export const TOOL_LABELS: Record<AgentTool, string> = {
  record: 'Inbox record',
  close: 'Inbox close',
  order_prs: 'Inbox PR order',
  set_milestones: 'Inbox milestones',
}
