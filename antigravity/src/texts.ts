import type { Host } from '../../core/domain/model-text'

/**
 * The name agy gives the inbox's MCP server, `<plugin>_<server>`. The model reaches its tools through agy's own
 * `call_mcp_tool`, and agy shows a call as `inbox_inbox/<tool>`.
 */
export const INBOX_SERVER = 'inbox_inbox'

export const ANTIGRAVITY: Host = {
  agent: 'Antigravity',
  surface: 'the inbox pane in Herdr',
  band: null,
  findingsIn: 'the Finds tab of the inbox pane in Herdr',
  prsIn: 'the PRs tab of the inbox pane in Herdr',
  recordTool: `${INBOX_SERVER}/record`,
  closeTool: `${INBOX_SERVER}/close`,
  splitsPlanIntoSubjects: false,
  keepsFollowUpsOutsideDoneMilestones: false,
  heldActRule: null,
  intro:
    "The inbox shows the user what waits on them: your open questions and the tasks only they can do, in the inbox pane in Herdr, and your findings, in the pane's Finds tab.",
}
