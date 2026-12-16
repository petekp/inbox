import { AGENT_NAMES } from '../../core/domain/client-features'
import type { Host } from '../../core/domain/model-text'
import type { AgentTool } from '../../core/runtime/tools'

/** The name agy gives the inbox's MCP server, `<plugin>_<server>`, as permission rules and `call_mcp_tool` name it. */
export const INBOX_SERVER = 'inbox_inbox'

/** The name agy declares an always-loaded inbox tool to the model by, `mcp_<plugin>_<server>_<tool>`. */
export const inboxToolName = (tool: AgentTool) => `mcp_${INBOX_SERVER}_${tool}`

/** The `_meta` of a listed tool that agy declares to the model by name, with its description and argument descriptions. */
export const ALWAYS_LOAD_META = { 'antigravity/alwaysLoad': true } as const

export const ANTIGRAVITY: Host = {
  agent: AGENT_NAMES.antigravity,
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
