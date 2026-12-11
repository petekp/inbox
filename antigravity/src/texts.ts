import type { Host } from '../../core/domain/model-text'

/** The name agy gives the inbox's MCP server, `<plugin>_<server>`, as permission rules and `call_mcp_tool` name it. */
export const INBOX_SERVER = 'inbox_inbox'

/** The inbox tools the server marks always loaded, which the model then calls by `inboxToolName`. */
export const INBOX_TOOLS = ['record', 'close', 'order_prs'] as const

/** The name agy declares an always-loaded inbox tool to the model by, `mcp_<plugin>_<server>_<tool>`. */
export const inboxToolName = (tool: (typeof INBOX_TOOLS)[number]) => `mcp_${INBOX_SERVER}_${tool}`

export const ANTIGRAVITY: Host = {
  agent: 'Antigravity',
  surface: 'the inbox pane in Herdr',
  band: null,
  findingsIn: 'the Finds tab of the inbox pane in Herdr',
  prsIn: 'the PRs tab of the inbox pane in Herdr',
  recordTool: inboxToolName('record'),
  closeTool: inboxToolName('close'),
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  heldActRule: null,
  intro:
    "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the inbox pane in Herdr, and your findings, in the pane's Finds tab.",
}
