import { redraw } from './mod-drawn'
import type { Mod } from './mod-ports'
import { mod } from './mod-state'
import { CLAUDE_CODE } from '../../core/domain/model-text'
import { agentTools, type AgentTool } from '../../core/runtime/tools'

/**
 * The name the transcript shows for each inbox tool. Claude Code 2.1.333 and later read it. Earlier engines drop
 * every ToolSpec field except name, description, inputSchema and isDeferred. The model reads the tool's name, not its
 * title.
 */
const TOOL_TITLES: Record<AgentTool, string> = {
  record: 'Record an item',
  close: 'Close an item',
  order_prs: 'Rank PRs',
  set_milestones: 'Set the goal and milestones',
}

/** The full names of the inbox tools the engine accepted, as `mcp__<plugin>__<name>`. */
let registeredNames: string[] = []

/**
 * Registers the inbox tools and sets `mod.toolsRefused` when any of them does not reach the agent. Managed
 * `allowedMcpServers` refuses the registration. `deniedMcpServers` naming the inbox, or a permission deny rule, accepts
 * it and leaves the tool out of the session's list.
 */
export async function registerAgentTools(m: Mod): Promise<void> {
  const tools = agentTools(CLAUDE_CODE)
  const answers = await Promise.all(
    tools.map(tool =>
      m.setup.registerTool({ ...tool, title: TOOL_TITLES[tool.name] }).then(
        r => r.tool,
        () => null,
      ),
    ),
  )
  registeredNames = answers.filter((name): name is string => name !== null)
  mod.toolsRefused = registeredNames.length < tools.length || (await isAnyToolUnlisted(m)) === true
}

/** Reads the session's tool list again, and redraws when whether every inbox tool reaches the agent changed. */
export async function recheckAgentTools(m: Mod): Promise<void> {
  if (registeredNames.length < agentTools(CLAUDE_CODE).length) return
  const isUnlisted = await isAnyToolUnlisted(m)
  if (isUnlisted === null || isUnlisted === mod.toolsRefused) return
  mod.toolsRefused = isUnlisted
  await redraw(m)
}

/** Null when the engine could not list the session's tools. */
async function isAnyToolUnlisted(m: Mod): Promise<boolean | null> {
  const listed = await m.setup.listTools().catch(() => null)

  return listed === null ? null : registeredNames.some(name => !listed.includes(name))
}
