import { AGENT_NAMES } from '../../core/domain/client-features'
import type { Host } from '../../core/domain/model-text'
import type { AgentTool } from '../../core/runtime/tools'

/** The name agy gives the inbox's MCP server, `<plugin>_<server>`, as permission rules and `call_mcp_tool` name it. */
export const INBOX_SERVER = 'inbox_inbox'

/** The tool that opens Inbox in Antigravity.app's side pane, for the person's `/inbox`. */
export const OPEN_TOOL = 'open_inbox'

/** How the guidance names an inbox tool. agy lists the inbox's tools by name only, and the model calls each through `call_mcp_tool`. */
const inboxToolCall = (tool: AgentTool) => `call_mcp_tool (ServerName ${INBOX_SERVER}, ToolName ${tool})`

export const ANTIGRAVITY: Host = {
  agent: AGENT_NAMES.antigravity,
  surface: 'the inbox pane in Herdr',
  band: null,
  findingsIn: 'the Finds tab of the inbox pane in Herdr',
  prsIn: 'the PRs tab of the inbox pane in Herdr',
  statusIn: 'the Status tab of the inbox pane in Herdr',
  recordTool: inboxToolCall('record'),
  closeTool: inboxToolCall('close'),
  milestonesTool: inboxToolCall('set_milestones'),
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  planRule: `When the user approves a plan with phases, or asks to set or change the goal or its milestones, set them in that turn with ${inboxToolCall('set_milestones')}, one milestone for each phase.`,
  tellsSubagentCalls: false,
  askRules:
    'Leave out a step outside the task, such as a commit nobody asked for, and say in your reply that you have not taken it. When the user asks you to record a question, leave it open, even when the record answer lists an earlier answer like it.',
  intro:
    "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the inbox pane in Herdr, and your findings, in the pane's Finds tab.",
}

export const ANTIGRAVITY_DESKTOP: Host = {
  ...ANTIGRAVITY,
  surface: 'the Inbox side pane in Antigravity',
  findingsIn: 'the Finds tab of the Inbox side pane',
  prsIn: 'the PRs tab of the Inbox side pane',
  statusIn: 'the Status tab of the Inbox side pane',
  intro:
    "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the Inbox side pane in Antigravity, and your findings, in the pane's Finds tab.",
}
